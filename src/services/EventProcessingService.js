/**
 * Event Processing Service
 * Handles filtering, grouping, and processing of log events by interaction UUID
 * Single responsibility: Event processing operations
 */

const EXPOSITION_TRANSITION = 'status/exposition';
const MODEL_GENERATION_TYPE = 'Model Generation';
const INTENT_HANDLING_TYPE = 'Intent Handling';

/**
 * Step content section for each cpee:info lifecycle/artefact pair of a Model Generation exposition
 */
const SECTION_BY_LIFECYCLE_AND_ARTEFACT = {
    input: {
        'CPEE Tree': 'inputCpeeTree',
        'Mermaid': 'inputIntermediate',
        'User Input': 'userInput'
    },
    result: {
        'Mermaid': 'outputIntermediate',
        'CPEE Tree': 'outputCpeeTree'
    }
};

export class EventProcessingService {
    /**
     * Create a new EventProcessingService instance
     */
    constructor() {
        // No dependencies - pure processing logic
    }

    /**
     * Filter events by lifecycle transition type
     * @param {Array} events - Array of events
     * @param {string} transitionType - Lifecycle transition type to filter
     * @returns {Array} Filtered events
     * @throws {Error} If parameters are invalid
     */
    filterEventsByTransition(events, transitionType) {
        if (!Array.isArray(events)) {
            throw new Error('EventProcessingService: Events must be an array');
        }
        
        if (!transitionType || typeof transitionType !== 'string') {
            throw new Error('EventProcessingService: Transition type must be a non-empty string');
        }
        
        return events.filter(event => 
            event?.event?.['cpee:lifecycle:transition'] === transitionType
        );
    }

    /**
     * Get the step content section an exposition event belongs to, based on its cpee:info
     * @param {Object} event - Unwrapped exposition event
     * @returns {string|null} Section key (e.g. 'inputCpeeTree') or null if the event is not step content
     */
    getExpositionSection(event) {
        const info = event?.['cpee:info'];
        if (info?.type !== MODEL_GENERATION_TYPE) {
            return null;
        }
        return SECTION_BY_LIFECYCLE_AND_ARTEFACT[info.lifecycle]?.[info.artefact] ?? null;
    }

    /**
     * Group Intent Handling and Model Generation exposition events into steps by cpee:interaction_uuid.
     * Interactions without any Model Generation step content (e.g. denied intents) are omitted.
     * @param {Array} logData - Parsed log events
     * @returns {Array<{interactionUuid: string, events: Array, timestamp: string}>} Steps in chronological order
     * @throws {Error} If logData is invalid
     */
    groupExpositionEventsByInteraction(logData) {
        const stepGroups = new Map();

        for (const eventWrapper of this.filterEventsByTransition(logData, EXPOSITION_TRANSITION)) {
            const event = eventWrapper.event;
            const interactionUuid = event['cpee:interaction_uuid'];
            const type = event['cpee:info']?.type;
            if (!interactionUuid || (type !== MODEL_GENERATION_TYPE && type !== INTENT_HANDLING_TYPE)) {
                continue;
            }

            if (!stepGroups.has(interactionUuid)) {
                stepGroups.set(interactionUuid, { interactionUuid, events: [], timestamp: null, hasContent: false });
            }
            const group = stepGroups.get(interactionUuid);
            group.events.push(event);
            group.hasContent ||= this.getExpositionSection(event) !== null;

            const timestamp = event['time:timestamp'];
            if (timestamp && (!group.timestamp || new Date(timestamp) < new Date(group.timestamp))) {
                group.timestamp = timestamp;
            }
        }

        return [...stepGroups.values()]
            .filter(group => group.hasContent)
            .map(({ interactionUuid, events, timestamp }) => ({ interactionUuid, events, timestamp }))
            .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    }

    /**
     * Get the LLM used for a step from the cpee:info of its Model Generation events
     * @param {Array} events - Unwrapped exposition events of a single step
     * @returns {string|null} LLM name or null if none is logged
     */
    getUsedLLM(events) {
        const generationEvent = events.find(event =>
            event['cpee:info']?.type === MODEL_GENERATION_TYPE && event['cpee:info'].llm
        );
        return generationEvent?.['cpee:info'].llm ?? null;
    }

    /**
     * Extract step metadata (mode, token usage, change summary) from the exposition events of a step
     * @param {Array} events - Unwrapped exposition events of a single step
     * @returns {{mode: string|null, intentTokens: {input: number, output: number}|null, generationTokens: {input: number, output: number}|null, changeSummary: string|null}}
     */
    extractStepMetadata(events) {
        const metadata = { mode: null, intentTokens: null, generationTokens: null, changeSummary: null };

        for (const event of events) {
            const { type, lifecycle, artefact } = event['cpee:info'] ?? {};
            const exposition = event['cpee:exposition'];

            if (artefact === 'Tokens' && lifecycle === 'result') {
                const tokens = this.parseTokenUsage(exposition);
                if (type === INTENT_HANDLING_TYPE) {
                    metadata.intentTokens = tokens;
                } else if (type === MODEL_GENERATION_TYPE) {
                    metadata.generationTokens = tokens;
                }
            } else if (type === MODEL_GENERATION_TYPE && lifecycle === 'start' && artefact === 'Message') {
                metadata.mode = String(exposition ?? '').trim().replace(/\s+model$/i, '') || null;
            } else if (type === MODEL_GENERATION_TYPE && lifecycle === 'result' && artefact === 'Change Summary') {
                metadata.changeSummary = String(exposition ?? '').trim() || null;
            }
        }

        return metadata;
    }

    /**
     * Parse a Tokens exposition ('{"input":1337,"output":293}')
     * @param {string|Object} exposition - Raw exposition value
     * @returns {{input: number, output: number}|null} Token usage or null if not parseable
     */
    parseTokenUsage(exposition) {
        let tokens = exposition;
        if (typeof exposition === 'string') {
            try {
                tokens = JSON.parse(exposition);
            } catch {
                return null;
            }
        }
        if (!tokens || typeof tokens !== 'object') {
            return null;
        }
        const input = Number(tokens.input);
        const output = Number(tokens.output);
        return Number.isFinite(input) && Number.isFinite(output) ? { input, output } : null;
    }

    /**
     * Lightweight check to see if log has any steps (for scanning optimization)
     * @param {Array} logData - Parsed log events
     * @returns {{hasSteps: boolean, stepCount: number}} Object indicating if steps exist and count
     * @throws {Error} If logData is invalid
     */
    hasStepsInLog(logData) {
        if (!Array.isArray(logData)) {
            throw new Error('EventProcessingService: Log data must be an array');
        }

        const stepCount = this.groupExpositionEventsByInteraction(logData).length;
        return { hasSteps: stepCount > 0, stepCount };
    }

    /**
     * Extract content object from events for display purposes
     * @param {Array} events - Events for a single step
     * @returns {Object} Content object with 5 sections
     */
    extractContentFromEvents(events) {
        const content = {
            inputCpeeTree: 'Not found',
            inputIntermediate: 'Not found',
            userInput: 'Not found',
            outputIntermediate: 'Not found',
            outputCpeeTree: 'Not found'
        };
        
        events.forEach(event => {
            const section = this.getExpositionSection(event);
            if (section) {
                content[section] = String(event['cpee:exposition'] ?? '');
            }
        });
        
        return content;
    }

    /**
     * Extract clean user input text from raw log content
     * Removes formatting and normalizes whitespace
     * @param {string} content - Raw content from logs
     * @returns {string} Clean user input text
     */
    extractCleanUserInput(content) {
        if (!content || typeof content !== 'string') {
            return '';
        }

        // Remove any leading whitespace from each line (handles indentation)
        let cleanedText = content.trim().split('\n').map(line => line.trimStart()).join('\n');
        
        // Remove any additional comment patterns that might be present
        cleanedText = cleanedText.replace(/<!--[\s\S]*?-->/g, '').trim();
        
        // Remove any markdown-style formatting if present
        cleanedText = cleanedText.replace(/```[\s\S]*?```/g, '').trim();
        
        // Clean up extra whitespace and normalize line endings
        cleanedText = cleanedText.replace(/\r\n/g, '\n');
        cleanedText = cleanedText.replace(/\n\s*\n/g, '\n');
        cleanedText = cleanedText.trim();
        
        return cleanedText;
    }

    /**
     * Get user input text for a step (for dropdown display)
     * @param {CPEEStep} step - CPEE step object
     * @param {number} [maxLength] - Optional maximum length before truncation
     * @returns {string|null} User input text or null if not available
     */
    getUserInputForStep(step, maxLength) {
        if (!step) {
            return null;
        }

        try {
            // Get user input from raw content
            const userInputRaw = step.getUserInputRaw ? step.getUserInputRaw() : step.rawContent?.userInputRaw;
            if (userInputRaw && userInputRaw.getText) {
                let text = userInputRaw.getText();
                
                // Use comprehensive cleaning from extractCleanUserInput
                text = this.extractCleanUserInput(text);
                
                // Return null if empty after cleaning
                if (!text || text.length === 0) {
                    return null;
                }
                
                // Only truncate if maxLength is explicitly provided
                if (maxLength !== undefined) {
                    return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
                }
                
                // Return full text if no maxLength provided
                return text;
            }
        } catch (error) {
            console.warn('EventProcessingService: Error getting user input for step:', error);
        }

        return null;
    }
}


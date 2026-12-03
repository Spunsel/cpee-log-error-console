/**
 * Step Assembly Service
 * Orchestrates the assembly of CPEEStep objects from log events
 * Single responsibility: Step creation orchestration
 */

import { CPEEStep } from '../models/CPEEStep.js';

export class StepAssemblyService {
    /**
     * Create a new StepAssemblyService instance
     * @param {EventProcessingService} eventProcessingService - Service for event processing
     * @param {ContentProcessingService} contentProcessingService - Service for content processing
     * @param {TaskMappingService} taskMappingService - Service for task mapping
     * @param {TraceCalculationService} traceCalculationService - Service for trace calculation
     */
    constructor(eventProcessingService, contentProcessingService, taskMappingService, traceCalculationService) {
        if (eventProcessingService === null || eventProcessingService === undefined) {
            throw new TypeError('eventProcessingService is required');
        }
        if (contentProcessingService === null || contentProcessingService === undefined) {
            throw new TypeError('contentProcessingService is required');
        }
        if (taskMappingService === null || taskMappingService === undefined) {
            throw new TypeError('taskMappingService is required');
        }
        if (traceCalculationService === null || traceCalculationService === undefined) {
            throw new TypeError('traceCalculationService is required');
        }
        
        this.eventProcessingService = eventProcessingService;
        this.contentProcessingService = contentProcessingService;
        this.taskMappingService = taskMappingService;
        this.traceCalculationService = traceCalculationService;
    }

    /**
     * Parse steps from log data
     * @param {Array} logData - Log data array
     * @param {Object} options - Optional configuration
     * @param {boolean} options.calculateTraces - Calculate traces (default: false)
     * @param {Object} options.traceOptions - Trace calculation options
     * @returns {Promise<Array<CPEEStep>>} Array of CPEEStep instances
     */
    async parseStepsFromLog(logData, options = {}) {
        if (!Array.isArray(logData)) {
            throw new Error('StepAssemblyService: Log data must be an array');
        }
        
        const { calculateTraces = false, traceOptions = {} } = options;
        const defaultTraceOptions = {
            maxLoopIterations: 1,
            maxPathLength: 50,
            ...traceOptions
        };
        
        console.log(`[StepAssemblyService] Parsing steps from log (calculateTraces: ${calculateTraces})`);
        
        const steps = this.eventProcessingService.groupExpositionEventsByInteraction(logData);
        
        console.log(`[StepAssemblyService] Found ${steps.length} model generation interactions`);
        
        // Extract content from each step and create CPEEStep objects
        const cpeeSteps = steps.map((step, index) => {
            // Extract content object for display using EventProcessingService
            const content = this.eventProcessingService.extractContentFromEvents(step.events);
            
            // Create step with extracted content
            const cpeeStep = new CPEEStep(
                index + 1,
                step.interactionUuid,
                step.timestamp,
                content
            );
            cpeeStep.usedLLM = this.eventProcessingService.getUsedLLM(step.events);
            Object.assign(cpeeStep, this.eventProcessingService.extractStepMetadata(step.events));
            
            // Process events to populate raw content
            step.events.forEach(event => {
                this.processExpositionEvent(event, cpeeStep);
            });
            
            // Extract tasks and generate task mapping using TaskMappingService
            this.taskMappingService.generateTaskMapping(cpeeStep);
            
            return cpeeStep;
        });
        
        // Calculate traces for all steps in parallel if requested
        if (calculateTraces) {
            console.log(`[StepAssemblyService] Calculating traces for ${cpeeSteps.length} steps in parallel`);
            const tracePromises = cpeeSteps.map(cpeeStep => 
                this.traceCalculationService.calculateTracesForStep(cpeeStep, defaultTraceOptions)
            );
            await Promise.all(tracePromises);
            console.log(`[StepAssemblyService] Trace calculation completed for ${cpeeSteps.length} steps`);
        }
        
        return cpeeSteps;
    }

    /**
     * Process a single exposition event and populate step with raw content
     * @param {Object} event - Exposition event
     * @param {CPEEStep} cpeeStep - Step to populate
     * @private
     */
    processExpositionEvent(event, cpeeStep) {
        const exposition = String(event['cpee:exposition'] ?? '');
        
        switch (this.eventProcessingService.getExpositionSection(event)) {
            case 'inputCpeeTree': {
                const cleanedContent = this.contentProcessingService.processCPEETreeContent(exposition);
                cpeeStep.setInputCpeeTreeRaw(cleanedContent);
                cpeeStep.getInputCpeeTreeRaw().setRawExposition(exposition); // Store completely unprocessed content for Raw View
                break;
            }
            case 'inputIntermediate': {
                const mermaidRaw = cpeeStep.getInputMermaidRaw();
                mermaidRaw.setContent(this.contentProcessingService.processMermaidContent(exposition));
                mermaidRaw.setRawExposition(exposition); // Store completely unprocessed content for Raw View
                cpeeStep.setInputMermaidRaw(mermaidRaw);
                break;
            }
            case 'userInput':
                cpeeStep.setUserInputRaw(this.contentProcessingService.processUserInput(exposition));
                break;
            case 'outputIntermediate': {
                const mermaidRaw = cpeeStep.getOutputMermaidRaw();
                mermaidRaw.setContent(this.contentProcessingService.processMermaidContent(exposition));
                mermaidRaw.setRawExposition(exposition); // Store completely unprocessed content for Raw View
                cpeeStep.setOutputMermaidRaw(mermaidRaw);
                break;
            }
            case 'outputCpeeTree': {
                const cleanedContent = this.contentProcessingService.processCPEETreeContent(exposition);
                cpeeStep.setOutputCpeeTreeRaw(cleanedContent);
                cpeeStep.getOutputCpeeTreeRaw().setRawExposition(exposition); // Store completely unprocessed content for Raw View
                break;
            }
        }
    }
}


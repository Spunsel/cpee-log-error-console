/**
 * Mermaid Parser
 * Comprehensive parsing, validation, and preprocessing for Mermaid diagrams
 * 
 * Consolidates all Mermaid-related functionality:
 * - Syntax validation and preprocessing
 * - Content cleaning from log exposition
 * - Markdown code block extraction
 * - CPEE-specific comment removal
 */

export class MermaidParser {
    
    /**
     * Preprocess Mermaid syntax to fix common CPEE-to-Mermaid conversion issues
     * @param {string} code - Raw mermaid code
     * @returns {{code: string, appliedSteps: Array<{description: string, lineNumbers: Array<number>}>}} Preprocessed code and list of applied steps with line numbers
     */
    static preprocessSyntax(code) {
        let processedCode = code;
        const appliedSteps = [];
        const originalCode = code;
        
        // Helper function to find line numbers where a regex matches
        const findLineNumbers = (text, regex) => {
            const lines = text.split('\n');
            const lineNumbers = [];
            // Create a fresh regex for each search to avoid state issues
            const testRegex = new RegExp(regex.source, regex.flags);
            lines.forEach((line, index) => {
                if (testRegex.test(line)) {
                    lineNumbers.push(index + 1); // 1-based line numbers
                }
            });
            return lineNumbers;
        };
        
        // Helper function to find line numbers for multi-line patterns
        const findLineNumbersMultiLine = (text, regex) => {
            const lineNumbers = [];
            let match;
            // Reset regex to search from beginning
            const globalRegex = new RegExp(regex.source, regex.flags + (regex.global ? '' : 'g'));
            while ((match = globalRegex.exec(text)) !== null) {
                // Find which line this match starts on
                const beforeMatch = text.substring(0, match.index);
                const lineNumber = beforeMatch.split('\n').length;
                lineNumbers.push(lineNumber);
            }
            return lineNumbers;
        };

        // Fix 1: Remove empty edge labels that cause parse errors
        const beforeFix1 = processedCode;
        const fix1LineNumbers = new Set();
        // Find line numbers for each pattern and add them all to the set
        findLineNumbers(processedCode, /-->\|""\|/).forEach(lineNum => {
            if (lineNum !== null && lineNum !== undefined && lineNum > 0) {
                fix1LineNumbers.add(lineNum);
            }
        });
        findLineNumbers(processedCode, /-->\|''\|/).forEach(lineNum => {
            if (lineNum !== null && lineNum !== undefined && lineNum > 0) {
                fix1LineNumbers.add(lineNum);
            }
        });
        findLineNumbers(processedCode, /-->\|\|\|/).forEach(lineNum => {
            if (lineNum !== null && lineNum !== undefined && lineNum > 0) {
                fix1LineNumbers.add(lineNum);
            }
        });
        processedCode = processedCode.replace(/-->\|""\|/g, '-->');
        processedCode = processedCode.replace(/-->\|''\|/g, '-->');
        processedCode = processedCode.replace(/-->\|\|\|/g, '-->');
        if (beforeFix1 !== processedCode) {
            appliedSteps.push({
                description: 'Removed empty edge labels',
                lineNumbers: Array.from(fix1LineNumbers).sort((a, b) => a - b)
            });
        }
        
        // Fix 3: Remove spaces after node IDs that cause parsing issues
        const beforeFix3 = processedCode;
        const fix3LineNumbers = findLineNumbersMultiLine(processedCode, /(\w+:\w+:)\s+(\([^)]+\))/g);
        processedCode = processedCode.replace(/(\w+:\w+:)\s+(\([^)]+\))/g, '$1$2');
        if (beforeFix3 !== processedCode) {
            appliedSteps.push({
                description: 'Removed spaces after task ID',
                lineNumbers: Array.from(new Set(fix3LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 4: Replace double quotes with single quotes within task labels
        const beforeFix4 = processedCode;
        // Match task labels: nodeId:task:(label with "quotes")
        // Pattern: :task:(...) or :gateway:(...) etc. - any node type with parentheses containing double quotes
        const fix4LineNumbers = findLineNumbersMultiLine(processedCode, /:\w+:\([^)]*"[^)]*\)/g);
        // Replace all double quotes inside parentheses of node labels
        processedCode = processedCode.replace(/(:\w+:\([^)]*)"([^)]*\))/g, (match, beforeQuote, afterQuote) => {
            // Reconstruct the full label and replace all double quotes with single quotes
            // afterQuote already includes the closing parenthesis, so don't add another one
            const fullMatch = beforeQuote + '"' + afterQuote;
            return fullMatch.replace(/"/g, "'");
        });
        if (beforeFix4 !== processedCode) {
            appliedSteps.push({
                description: 'Replaced double quotes with single quotes in task labels',
                lineNumbers: Array.from(new Set(fix4LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 5: Remove empty parentheses - DISABLED: preserve empty parentheses like ()
        // Removed to preserve empty parentheses in Mermaid code (e.g., a1:task:())
        
        // Fix 6: Handle malformed edge syntax
        const beforeFix6 = processedCode;
        const fix6LineNumbers = findLineNumbersMultiLine(processedCode, /(\w+)\s*-->\s*$/gm);
        processedCode = processedCode.replace(/(\w+)\s*-->\s*$/gm, '$1');
        if (beforeFix6 !== processedCode) {
            appliedSteps.push({
                description: 'Fixed malformed edge syntax',
                lineNumbers: Array.from(new Set(fix6LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        
        // Fix 8: Remove space between node type and {x} (e.g., :exclusivegateway: {x} -> :exclusivegateway:{x})
        const beforeFix8 = processedCode;
        const fix8LineNumbers = findLineNumbersMultiLine(processedCode, /:(\w+):\s+\{x\}/g);
        processedCode = processedCode.replace(/:(\w+):\s+\{x\}/g, ':$1:{x}');
        if (beforeFix8 !== processedCode) {
            appliedSteps.push({
                description: 'Removed space after gateway ID',
                lineNumbers: Array.from(new Set(fix8LineNumbers)).sort((a, b) => a - b)
            });
            }
        
        // Fix 9: Complete incomplete node definitions (gateways, id:type: stubs, bare edge IDs)
        const fix9LineNumbers = [];
        const nodeSpecById = this.collectNodeSpecifications(processedCode);
        
        // Pattern to match gateway nodes: id:type: or id:type:{something}
        // Matches patterns like: pg1:parallelgateway: or pg1:parallelgateway:{AND}
        const gatewayPattern = /(\w+):(\w+):(\{[^}]+\})?/g;
        const gatewayMap = new Map(); // Map<id:type, fullSpecification>
        
        // First pass: find all gateway nodes and collect their full specifications
        let match;
        // Use the pattern directly since it already has the 'g' flag
        const globalPattern = new RegExp(gatewayPattern.source, gatewayPattern.flags);
        while ((match = globalPattern.exec(processedCode)) !== null) {
            const idType = match[1] + ':' + match[2] + ':'; // e.g., "pg1:parallelgateway:"
            const specification = match[3]; // e.g., "{AND}" or undefined
            
            // If this gateway has a specification, store it
            if (specification) {
                if (!gatewayMap.has(idType) || gatewayMap.get(idType) === null) {
                    gatewayMap.set(idType, specification);
                }
            } else {
                // Mark that this ID exists but might need a specification
                if (!gatewayMap.has(idType)) {
                    gatewayMap.set(idType, null);
                }
            }
        }
        
        // Second pass: replace incomplete gateway nodes and bare edge endpoint IDs
        const lines9 = processedCode.split('\n');
        const updatedLines = lines9.map((line, index) => {
            let updatedLine = line;
            
            // Complete incomplete gateway nodes (e.g. 5:exclusivegateway: -> 5:exclusivegateway:{x})
            gatewayMap.forEach((specification, idType) => {
                if (specification) {
                    const escapedIdType = idType.replace(/:/g, '\\:');
                    const incompletePattern = new RegExp(`\\b${escapedIdType}(?!\\{[^}]+\\})`, 'g');
                    const originalLine = updatedLine;
                    updatedLine = updatedLine.replace(incompletePattern, idType + specification);
                    if (updatedLine !== originalLine) {
                        fix9LineNumbers.push(index + 1);
                    }
                }
            });
            
            // Expand bare node IDs at edge endpoints (e.g. --> |label| 1 -> full id:type:(label))
            if (line.includes('-->') && nodeSpecById.size > 0) {
                const originalLine = updatedLine;
                nodeSpecById.forEach((fullSpec, nodeId) => {
                    const escapedId = nodeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const bareEdgePattern = new RegExp(
                        `(-->(?:\\s*\\|[^|]*\\|)?\\s*)\\b${escapedId}\\b(?!\\s*:)(?=\\s*$)`,
                        'g'
                    );
                    updatedLine = updatedLine.replace(bareEdgePattern, `$1${fullSpec}`);
                });
                if (updatedLine !== originalLine) {
                    fix9LineNumbers.push(index + 1);
                }
            }
            
            return updatedLine;
        });
        
        if (fix9LineNumbers.length > 0) {
            processedCode = updatedLines.join('\n');
            appliedSteps.push({
                description: `Completed ${fix9LineNumbers.length} incomplete node definition${fix9LineNumbers.length > 1 ? 's' : ''}`,
                lineNumbers: Array.from(new Set(fix9LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 10: Remove duplicate connection lines (exact duplicates)
        const lines = processedCode.split('\n');
        const seenConnections = new Map(); // Map<connectionLine, firstLineNumber>
        const duplicateLineNumbers = [];
        const filteredLines = [];
        
        lines.forEach((line, index) => {
            const trimmedLine = line.trim();
            
            // Check if this line contains a connection (-->)
            if (trimmedLine.includes('-->')) {
                // Check if we've seen this exact connection before
                if (seenConnections.has(trimmedLine)) {
                    // This is a duplicate, mark it for removal
                    duplicateLineNumbers.push(index + 1); // 1-based line numbers
                } else {
                    // First time seeing this connection, keep it
                    seenConnections.set(trimmedLine, index + 1);
                    filteredLines.push(line);
                }
            } else {
                // Not a connection line, keep it as-is
                filteredLines.push(line);
            }
        });
        
        if (duplicateLineNumbers.length > 0) {
            processedCode = filteredLines.join('\n');
            appliedSteps.push({
                description: `Removed ${duplicateLineNumbers.length} duplicate connection${duplicateLineNumbers.length > 1 ? 's' : ''}`,
                lineNumbers: duplicateLineNumbers.sort((a, b) => a - b)
            });
        }
        
        // Fix 11: Replace double quotes with single quotes in edge labels (conditions)
        // Only replace double quotes that appear after == or = (comparison operators)
        // Pattern: |"..."| where content contains nested double quotes after == or =
        // Example: |"data.refill == "no""| -> |"data.refill == 'no'"|
        const beforeFix11 = processedCode;
        const fix11LineNumbers = [];
        const lines11 = processedCode.split('\n');
        const updatedLines11 = lines11.map((line, index) => {
            let updatedLine = line;
            let hasChanges = false;
            
            // Match edge labels: |...| 
            // Pattern to match: |"..."| where content may contain nested double quotes
            const edgeLabelPattern = /\|([^|]*)\|/g;
            
            // Replace all edge labels in this line
            updatedLine = updatedLine.replace(edgeLabelPattern, (fullMatch, labelContent) => {
                // Check if label content contains double quotes
                if (!labelContent.includes('"')) {
                    return fullMatch; // No double quotes, no change needed
                }
                
                // Check if label contains == or = followed by double quotes
                // Pattern: == or = followed by optional whitespace and then a double quote
                if (!/(==|=)\s*"/.test(labelContent)) {
                    return fullMatch; // No == or = before double quotes, no change needed
                }
                
                // Replace double quotes that come after == or = with single quotes
                // Pattern: (==|=) followed by optional whitespace, then double quote, then value, then closing double quote
                // Replace: == "value" -> == 'value' or = "value" -> = 'value'
                const fixedContent = labelContent.replace(/(==|=)\s*"([^"]*)"/g, (match, operator, value) => {
                    hasChanges = true;
                    return `${operator} '${value}'`;
                });
                
                return `|${fixedContent}|`;
            });
            
            if (hasChanges) {
                fix11LineNumbers.push(index + 1); // 1-based line numbers
            }
            
            return updatedLine;
        });
        
        if (beforeFix11 !== updatedLines11.join('\n')) {
            processedCode = updatedLines11.join('\n');
            appliedSteps.push({
                description: `Replaced double quotes with single quotes in ${fix11LineNumbers.length} edge label${fix11LineNumbers.length > 1 ? 's' : ''}`,
                lineNumbers: Array.from(new Set(fix11LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 12: Wrap node labels containing parentheses in double quotes
        // Example: 1:task:(United States (Government)) -> 1:task:("United States (Government)")
        // Example: a43:subprocess:(Apply tire shine (optional)) -> a43:subprocess:("Apply tire shine (optional)")
        // Works for any node type: task, subprocess, etc.
        const beforeFix12 = processedCode;
        const fix12LineNumbers = [];
        const lines12 = processedCode.split('\n');
        const updatedLines12 = lines12.map((line, index) => {
            const updatedLine = line;
            let hasChanges = false;
            let result = '';
            let i = 0;
            
            while (i < updatedLine.length) {
                // Look for any node pattern: id:nodeType:(
                const nodeMatch = updatedLine.substring(i).match(/^(\w+):(\w+):\(/);
                
                if (nodeMatch) {
                    const id = nodeMatch[1];
                    const nodeType = nodeMatch[2];
                    const nodeStart = i + nodeMatch[0].length;
                    
                    // Skip start/end/escalate event nodes - they use multiple parentheses for styling, not labels
                    const nodeTypeLower = nodeType.toLowerCase();
                    if (nodeTypeLower.includes('start') || nodeTypeLower.includes('end') || nodeTypeLower.includes('escalate')) {
                        result += updatedLine[i];
                        i++;
                        continue;
                    }
                    
                    // Find the matching closing parenthesis
                    let depth = 1;
                    let pos = nodeStart;
                    
                    while (pos < updatedLine.length && depth > 0) {
                        if (updatedLine[pos] === '(') {
                            depth++;
                        } else if (updatedLine[pos] === ')') {
                            depth--;
                        }
                        pos++;
                    }
                    
                    if (depth === 0) {
                        // Found matching closing parenthesis
                        let label = updatedLine.substring(nodeStart, pos - 1);
                        
                        // Remove all backslashes before "(" or ")" within the label
                        const originalLabel = label;
                        label = label.replace(/\\+([()])/g, '$1');
                        const removedBackslashes = label !== originalLabel;
                        
                        // Check if label contains parentheses and is not already wrapped in quotes
                        const hasParentheses = label.includes('(') || label.includes(')');
                        const needsQuotes = hasParentheses && !(label.startsWith('"') && label.endsWith('"'));
                        
                        if (removedBackslashes || needsQuotes) {
                            hasChanges = true;
                            // Wrap in quotes if it contains parentheses
                            if (needsQuotes) {
                                result += `${id}:${nodeType}:("${label}")`;
                            } else {
                                // Only backslashes removed, no quotes needed
                                result += `${id}:${nodeType}:(${label})`;
                            }
                            i = pos;
                            continue;
                        } else {
                            // Node found but no change needed, add original
                            result += updatedLine.substring(i, pos);
                            i = pos;
                            continue;
                        }
                    }
                }
                
                // No match, add current character
                result += updatedLine[i];
                i++;
            }
            
            if (hasChanges) {
                fix12LineNumbers.push(index + 1); // 1-based line numbers
                return result;
            }
            
            return updatedLine;
        });
        
        if (beforeFix12 !== updatedLines12.join('\n')) {
            processedCode = updatedLines12.join('\n');
            appliedSteps.push({
                description: `Wrapped ${fix12LineNumbers.length} node${fix12LineNumbers.length > 1 ? 's' : ''} with nested parentheses in quotation marks`,
                lineNumbers: Array.from(new Set(fix12LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 13: Fill missing task labels by finding tasks with same ID that have labels
        const fix13LineNumbers = [];
        const taskLabelMap = new Map(); // Map<taskId, label>
        
        // First pass: collect all task nodes with labels (handles nested parentheses)
        // Use a depth-based approach to properly extract labels with nested parentheses
        let i = 0;
        while (i < processedCode.length) {
            // Look for task node pattern: id:task:(
            const taskMatch = processedCode.substring(i).match(/^(\w+):task:\(/);
            
            if (taskMatch) {
                const taskId = taskMatch[1];
                const taskStart = i + taskMatch[0].length;
                
                // Find the matching closing parenthesis
                let depth = 1;
                let pos = taskStart;
                
                while (pos < processedCode.length && depth > 0) {
                    if (processedCode[pos] === '(') {
                        depth++;
                    } else if (processedCode[pos] === ')') {
                        depth--;
                    }
                    pos++;
                }
                
                if (depth === 0) {
                    // Found matching closing parenthesis
                    const label = processedCode.substring(taskStart, pos - 1);
                    // Store the label for this task ID (keep first occurrence if multiple exist)
                    if (!taskLabelMap.has(taskId)) {
                        taskLabelMap.set(taskId, label);
                    }
                    i = pos;
                    continue;
                }
            }
            
            i++;
        }
        
        // Second pass: find tasks missing labels and fill them in
        const lines13 = processedCode.split('\n');
        const updatedLines13 = lines13.map((line, index) => {
            let updatedLine = line;
            let hasChanges = false;
            
            // Pattern to match task nodes without labels: id:task: not followed by (
            // This matches patterns like: a5:task: or a5:task:--> or a5:task:|label|
            // We need to be careful not to match tasks that already have labels
            const taskWithoutLabelPattern = /(\w+):task:(?!\()/g;
            
            updatedLine = updatedLine.replace(taskWithoutLabelPattern, (match, taskId) => {
                // Check if we have a label for this task ID
                if (taskLabelMap.has(taskId)) {
                    const label = taskLabelMap.get(taskId);
                    hasChanges = true;
                    // Replace id:task: with id:task:(label)
                    return `${taskId}:task:(${label})`;
                }
                // No label found, keep original
                return match;
            });
            
            if (hasChanges) {
                fix13LineNumbers.push(index + 1); // 1-based line numbers
            }
            
            return updatedLine;
        });
        
        if (fix13LineNumbers.length > 0) {
            processedCode = updatedLines13.join('\n');
            appliedSteps.push({
                description: `Filled missing task labels for ${fix13LineNumbers.length} task${fix13LineNumbers.length > 1 ? 's' : ''}`,
                lineNumbers: Array.from(new Set(fix13LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 14: Normalize parentheses for start/end nodes
        // If opening and closing parentheses are unequal, normalize to the higher count
        // Examples: (Start)) -> ((Start)), (End))) -> (((End))), (((End)) -> (((End)))
        const beforeFix14 = processedCode;
        const fix14LineNumbers = [];
        const lines14 = processedCode.split('\n');
        const updatedLines14 = lines14.map((line, index) => {
            let updatedLine = line;
            let hasChanges = false;
            
            // Pattern to match start/end nodes: id:startevent:((Start)) or id:endevent:(((End)))
            // Captures: id, node type, opening parens, node name (any text), closing parens
            // Matches any text between parentheses, not just "Start" or "End"
            const startEndPattern = /(\w+):(startevent|endevent):(\(+)([^)]+)(\)+)/g;
            
            updatedLine = updatedLine.replace(startEndPattern, (match, id, nodeType, openParens, nodeName, closeParens) => {
                const openCount = openParens.length;
                const closeCount = closeParens.length;
                
                // If counts are equal, no change needed
                if (openCount === closeCount) {
                    return match;
                }
                
                // Normalize to the higher count
                const normalizedCount = Math.max(openCount, closeCount);
                const normalizedOpenParens = '('.repeat(normalizedCount);
                const normalizedCloseParens = ')'.repeat(normalizedCount);
                
                hasChanges = true;
                return `${id}:${nodeType}:${normalizedOpenParens}${nodeName}${normalizedCloseParens}`;
            });
            
            if (hasChanges) {
                fix14LineNumbers.push(index + 1); // 1-based line numbers
            }
            
            return updatedLine;
        });
        
        if (beforeFix14 !== updatedLines14.join('\n')) {
            processedCode = updatedLines14.join('\n');
            appliedSteps.push({
                description: `Fixed mismatched parentheses in ${fix14LineNumbers.length} start/end node${fix14LineNumbers.length > 1 ? 's' : ''}`,
                lineNumbers: Array.from(new Set(fix14LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        // Fix 15: Wrap conditions with nested parentheses in quotation marks
        // Example: |No high risk or conditions in Art. 34(3) are met| -> |"No high risk or conditions in Art. 34(3) are met"|
        const beforeFix15 = processedCode;
        const fix15LineNumbers = [];
        const lines15 = processedCode.split('\n');
        const updatedLines15 = lines15.map((line, index) => {
            let updatedLine = line;
            let hasChanges = false;
            
            // Pattern to match edge labels: |condition text|
            // We need to match conditions that contain nested parentheses like (3) or 34(3)
            const edgeLabelPattern = /\|([^|]*)\|/g;
            
            updatedLine = updatedLine.replace(edgeLabelPattern, (fullMatch, conditionText) => {
                // Check if condition is already wrapped in quotes
                const trimmedCondition = conditionText.trim();
                if (trimmedCondition.startsWith('"') && trimmedCondition.endsWith('"')) {
                    return fullMatch; // Already quoted, no change needed
                }
                
                // Check if condition contains nested parentheses
                // Pattern: text followed by opening paren, some content, closing paren
                // Examples: "34(3)", "(3)", "Art. 34(3)"
                const hasNestedParentheses = /\([^)]+\)/.test(conditionText);
                
                if (hasNestedParentheses) {
                    hasChanges = true;
                    // Wrap the condition in quotes
                    return `|"${conditionText}"|`;
                }
                
                return fullMatch; // No nested parentheses, no change needed
            });
            
            if (hasChanges) {
                fix15LineNumbers.push(index + 1); // 1-based line numbers
            }
            
            return updatedLine;
        });
        
        if (beforeFix15 !== updatedLines15.join('\n')) {
            processedCode = updatedLines15.join('\n');
            appliedSteps.push({
                description: `Wrapped ${fix15LineNumbers.length} condition${fix15LineNumbers.length > 1 ? 's' : ''} with nested parentheses in quotation marks`,
                lineNumbers: Array.from(new Set(fix15LineNumbers)).sort((a, b) => a - b)
            });
        }
        
        if (originalCode !== processedCode && appliedSteps.length > 0) {
            console.log('🔧 Mermaid preprocessing applied:', appliedSteps.map(s => s.description));
        }
        
        return {
            code: processedCode,
            appliedSteps: appliedSteps
        };
    }

    /**
     * Collect the most complete node specification for each node ID in the diagram.
     * @param {string} code - Mermaid flowchart code
     * @returns {Map<string, string>} Map of node id to full specification (e.g. "1:task:(Label)")
     */
    static collectNodeSpecifications(code) {
        const nodeSpecMap = new Map();
        let i = 0;

        while (i < code.length) {
            const match = code.substring(i).match(/^(\w+):(\w+):/);
            if (!match) {
                i++;
                continue;
            }

            const nodeId = match[1];
            const nodeType = match[2];
            const specStart = i;
            const contentStart = i + match[0].length;
            const nodeTypeLower = nodeType.toLowerCase();
            let specEnd = contentStart;

            if (nodeTypeLower.includes('start') || nodeTypeLower.includes('end') || nodeTypeLower.includes('escalate')) {
                let depth = 0;
                let pos = contentStart;
                while (pos < code.length) {
                    if (code[pos] === '(') {
                        depth++;
                    } else if (code[pos] === ')') {
                        depth--;
                        if (depth === 0) {
                            specEnd = pos + 1;
                            break;
                        }
                    }
                    pos++;
                }
            } else if (code[contentStart] === '{') {
                let depth = 0;
                let pos = contentStart;
                while (pos < code.length) {
                    if (code[pos] === '{') {
                        depth++;
                    } else if (code[pos] === '}') {
                        depth--;
                        if (depth === 0) {
                            specEnd = pos + 1;
                            break;
                        }
                    }
                    pos++;
                }
            } else if (code[contentStart] === '(') {
                let depth = 1;
                let pos = contentStart + 1;
                while (pos < code.length && depth > 0) {
                    if (code[pos] === '(') {
                        depth++;
                    } else if (code[pos] === ')') {
                        depth--;
                    }
                    pos++;
                }
                specEnd = pos;
            } else {
                i = contentStart;
                continue;
            }

            const fullSpec = code.substring(specStart, specEnd);
            const existing = nodeSpecMap.get(nodeId);
            if (!existing || this.isMoreCompleteNodeSpec(fullSpec, existing)) {
                nodeSpecMap.set(nodeId, fullSpec);
            }

            i = Math.max(specEnd, i + 1);
        }

        return nodeSpecMap;
    }

    /**
     * Prefer specifications that include labels or gateway markers over bare id:type: stubs.
     * @param {string} candidate - Candidate node specification
     * @param {string} existing - Existing node specification
     * @returns {boolean} True when candidate is more complete than existing
     */
    static isMoreCompleteNodeSpec(candidate, existing) {
        if (candidate.length !== existing.length) {
            return candidate.length > existing.length;
        }
        const candidateHasBody = /[({]/.test(candidate);
        const existingHasBody = /[({]/.test(existing);
        return candidateHasBody && !existingHasBody;
    }

    /**
     * Extract diagram type from Mermaid code
     * Only extracts workflow/process-relevant diagram types for CPEE transformations
     * @param {string} code - Mermaid code
     * @returns {string|null} Diagram type or null if not found
     */
    static extractDiagramType(code) {
        if (!code || typeof code !== 'string') {
            return null;
        }

        const lowerCode = code.toLowerCase();
        
        // Only workflow/process-relevant diagram types for CPEE transformations (not all may be relevant but keep for robustness)
        // in particular: "bpmn" is not valid Mermaid graph type
        // Order matters - check more specific first
        // State diagrams - for state machine workflows
        if (lowerCode.includes('statediagram-v2')) {
            return 'stateDiagram-v2';
        }
        if (lowerCode.includes('statediagram')) {
            return 'stateDiagram';
        }
        // Sequence diagrams - for process interactions
        if (lowerCode.includes('sequencediagram')) {
            return 'sequenceDiagram';
        }
        // Flow diagrams - core workflow representation (most common for CPEE)
        if (lowerCode.includes('flowchart')) {
            return 'flowchart';
        }
        if (lowerCode.includes('graph')) {
            return 'graph';
        }
        // User journey - for user-facing workflows
        if (lowerCode.includes('journey')) {
            return 'journey';
        }
        
        return null;
    }

    /**
     * Clean and validate Mermaid code
     * Comprehensive validation and cleaning for Mermaid diagrams
     * 
     * @param {string} code - Raw mermaid code
     * @param {boolean} preprocess - Whether to apply syntax preprocessing (default: true)
     * @returns {string} Cleaned and validated mermaid code
     * @throws {Error} If code is invalid
     */
    static cleanAndValidate(code, preprocess = true) {
        if (!code || typeof code !== 'string') {
            const error = new Error('Invalid Mermaid code input');
            error.name = 'MermaidValidationError';
            error.validationType = 'invalidInput';
            error.details = 'Input must be a non-empty string';
            throw error;
        }

        // Remove HTML comments and extra whitespace
        let cleanedCode = code.replace(/<!--[\s\S]*?-->/g, '').trim();

        // Remove Mermaid comment lines
        cleanedCode = cleanedCode.replace(/^\s*%%.*$/gm, '').trim();

        // Extract Mermaid code from markdown code blocks
        const mermaidBlockMatch = cleanedCode.match(/```mermaid\s*\n([\s\S]*?)\n\s*```/);
        if (mermaidBlockMatch) {
            cleanedCode = mermaidBlockMatch[1].trim();
        }

        // Remove any remaining markdown code block syntax that might be incomplete
        cleanedCode = cleanedCode.replace(/^```.*$/gm, '').trim();
        cleanedCode = cleanedCode.replace(/```\s*$/gm, '').trim();

        // Remove any leading/trailing whitespace and normalize line endings
        cleanedCode = cleanedCode.replace(/^\s+|\s+$/g, '');
        cleanedCode = cleanedCode.replace(/\r\n/g, '\n');

        // Remove all indentation: all lines start at column 0
        const lines = cleanedCode.split('\n');
        cleanedCode = lines.map(line => line.trimStart()).join('\n');

        let appliedSteps = [];

        // Fix common CPEE-to-Mermaid conversion issues (only if preprocess is true)
        if (preprocess) {
            const preprocessResult = this.preprocessSyntax(cleanedCode);
            cleanedCode = preprocessResult.code;
            appliedSteps = preprocessResult.appliedSteps;
        }

        if (cleanedCode.length === 0) {
            const error = new Error('Empty Mermaid code after cleaning');
            error.name = 'MermaidValidationError';
            error.validationType = 'emptyCode';
            error.details = 'Code became empty after cleaning and preprocessing';
            error.code = code; // Store original code for context
            throw error;
        }

        // Basic validation - check for valid workflow-relevant diagram type
        const diagramType = this.extractDiagramType(cleanedCode);
        if (!diagramType) {
            // Throw error with metadata for MermaidErrorHandler to format
            const error = new Error('Missing diagram type declaration');
            error.name = 'MermaidValidationError';
            error.validationType = 'missingDiagramType';
            error.code = cleanedCode;
            error.expected = ['flowchart', 'graph', 'stateDiagram', 'stateDiagram-v2', 'sequenceDiagram', 'journey'];
            
            // Extract the diagram type that was found (if any) for error message
            // Get the full first token (e.g., "bpmn-lr" not just "bpmn")
            const lines = cleanedCode.split('\n');
            const problematicLine = lines[0] || '';
            // Extract the first token (word characters, hyphens, underscores, etc. up to first whitespace)
            const diagramTypeMatch = problematicLine.match(/^\s*([^\s]+)/);
            error.got = diagramTypeMatch ? diagramTypeMatch[1] : 'unknown';
            
            throw error;
        }
        
        // Return object with code and preprocessing steps
        return {
            code: cleanedCode,
            appliedSteps: appliedSteps
        };
    }

    /**
     * Clean Mermaid content from log exposition
     * Removes all indentation: all lines start at column 0
     * 
     * @param {string} content - Raw content from exposition
     * @returns {string} Cleaned content with all indentation removed
     */
    static cleanMermaidContent(content) {
        if (!content) { 
            return content;
        }
        
        let cleaned = content;
        
        // Unescape escaped characters from YAML/log format
        // Order matters: unescape \\ last to avoid double-replacing
        cleaned = cleaned.replace(/\\n/g, '\n');
        cleaned = cleaned.replace(/\\t/g, '\t');
        cleaned = cleaned.replace(/\\"/g, '"');
        cleaned = cleaned.replace(/\\\\/g, '\\');
        
        // Extract ONLY the content within ```mermaid code block for Cleaned View
        // This removes all surrounding text description and shows only the Mermaid diagram code
        const mermaidBlockMatch = cleaned.match(/```mermaid\s*\n?([\s\S]*?)\n?\s*```/);
        if (mermaidBlockMatch && mermaidBlockMatch[1]) {
            cleaned = mermaidBlockMatch[1];
        } else {
            // Fallback: if no code block found, try to extract flowchart/graph content directly
            // This handles cases where content might already be just the Mermaid code
            const flowchartMatch = cleaned.match(/((?:flowchart|graph)\s+(?:LR|RL|TB|BT|TD)[\s\S]*)/i);
            if (flowchartMatch) {
                cleaned = flowchartMatch[1];
            } else {
                // Last resort: remove markdown markers if present
                cleaned = cleaned.replace(/```mermaid\s*/g, '');
                cleaned = cleaned.replace(/```\s*$/g, '');
            }
        }
        
        // Remove any leading/trailing whitespace
        cleaned = cleaned.trim();
        
        // Remove all indentation: all lines start at column 0
        const lines = cleaned.split('\n');
        cleaned = lines.map(line => line.trimStart()).join('\n');
        
        return cleaned;
    }

    /**
     * Minimal cleaning for Raw View - only removes comments, markdown markers, and removes indentation
     * Used for displaying un-preprocessed Mermaid code from logs in Raw View
     * Removes all indentation: all lines start at column 0
     * 
     * @param {string} content - Raw content from exposition
     * @returns {string} Minimally cleaned content with all indentation removed
     */
    static cleanMermaidForLogView(content) {
        if (!content) { 
            return content;
        }
        
        let cleaned = content;
        
        // Unescape escaped characters from YAML/log format
        // Order matters: unescape \\ last to avoid double-replacing
        cleaned = cleaned.replace(/\\n/g, '\n');
        cleaned = cleaned.replace(/\\t/g, '\t');
        cleaned = cleaned.replace(/\\"/g, '"');
        cleaned = cleaned.replace(/\\\\/g, '\\');
        
        // Remove markdown code block markers at the start
                cleaned = cleaned.replace(/^\s*```\s*mermaid\s*\n?/i, '');
        
        // Remove markdown code block markers at the end
                cleaned = cleaned.replace(/\n?\s*```\s*$/g, '');
        
        // Remove all indentation: all lines start at column 0
        const lines = cleaned.split('\n');
        cleaned = lines.map(line => line.trimStart()).join('\n');
        
        // Trim leading/trailing whitespace
        cleaned = cleaned.trim();
        
        return cleaned;
    }

}

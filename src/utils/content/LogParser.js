/**
 * Log Parser
 * Unified parser for XML and YAML content from log files
 * Provides consistent parsing, validation, and processing operations
 * 
 * Consolidates XMLParser and YAMLParser functionality
 */

import { fixUtf8MojibakeIfPresent } from '../text/utf8Mojibake.js';

export class LogParser {
    
    // YAML-specific constants
    static NULL_VALUES = ['~', 'null', 'Null', 'NULL', '__NOTSPECIFIED__'];

    // ============================================
    // XML PARSING METHODS
    // ============================================

    /**
     * Parse XML string to DOM document
     * @param {string} xmlString - XML string to parse
     * @returns {Document} Parsed XML document
     * @throws {Error} If parsing fails
     */
    static parseXML(xmlString) {
        if (!xmlString || typeof xmlString !== 'string') {
            throw new Error('LogParser: XML string must be a non-empty string');
        }
        
        try {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
            
            // Check for parsing errors
            const parseError = xmlDoc.querySelector('parsererror');
            if (parseError) {
                throw new Error(parseError.textContent);
            }
            
            return xmlDoc;
        } catch (error) {
            throw new Error(`LogParser: Failed to parse XML - ${error.message}`);
        }
    }

    /**
     * Convert XML document to jQuery object for WfAdaptor compatibility
     * @param {string} xmlString - XML string
     * @returns {Object} jQuery-wrapped XML document
     * @throws {Error} If jQuery is not available or parsing fails
     */
    static parseXMLForWfAdaptor(xmlString) {
        if (typeof $ === 'undefined') {
            throw new Error('LogParser: jQuery is required for WfAdaptor XML processing');
        }

        const xmlDoc = this.parseXML(xmlString);
        const jqueryXmlDoc = window.$(xmlDoc);
        return jqueryXmlDoc;
    }

    /**
     * Extract description element from XML
     * @param {string} xmlString - XML string
     * @returns {Object} Description element info
     */
    static extractDescriptionFromXML(xmlString) {
        const xmlDoc = this.parseXML(xmlString);
        const jqueryXmlDoc = window.$(xmlDoc);
        
        // Look for description as child element
        const descElement = jqueryXmlDoc.find('description');
        
        if (descElement.length === 0) {
            // Check if description is the root element
            if (xmlDoc.documentElement && xmlDoc.documentElement.tagName === 'description') {
                return {
                    found: true,
                    isRoot: true,
                    element: window.$(xmlDoc.documentElement),
                    wrapperDoc: window.$('<xml></xml>').append(window.$(xmlDoc.documentElement).clone())
                };
            } else {
                return {
                    found: false,
                    isRoot: false,
                    element: null,
                    wrapperDoc: null
                };
            }
        } else {
            return {
                found: true,
                isRoot: false,
                element: descElement,
                wrapperDoc: jqueryXmlDoc
            };
        }
    }

    /**
     * Serialize XML element to string
     * @param {Element} element - XML element
     * @returns {string} Serialized XML string
     */
    static serializeXMLToString(element) {
        return new XMLSerializer().serializeToString(element);
    }

    /**
     * Validate XML against expected structure
     * @param {string} xmlString - XML string to validate
     * @param {Array} requiredElements - Array of required element names
     * @returns {Object} Validation result
     */
    static validateXMLStructure(xmlString, requiredElements = ['description']) {
        try {
            const xmlDoc = this.parseXML(xmlString);
            const missing = [];
            const found = [];

            requiredElements.forEach(elementName => {
                const element = xmlDoc.querySelector(elementName);
                if (element) {
                    found.push(elementName);
                } else {
                    missing.push(elementName);
                }
            });

            return {
                valid: missing.length === 0,
                found: found,
                missing: missing,
                document: xmlDoc
            };
        } catch (error) {
            return {
                valid: false,
                found: [],
                missing: requiredElements,
                error: error.message,
                document: null
            };
        }
    }

    // ============================================
    // YAML PARSING METHODS
    // ============================================

    /**
     * Parse multi-document YAML content
     * @param {string} yamlContent - Full YAML content
     * @returns {Array} Array of parsed events
     * @throws {Error} If YAML content is invalid
     */
    static parseYAMLMultiDocument(yamlContent) {
        if (!yamlContent || typeof yamlContent !== 'string') {
            throw new Error('LogParser: Invalid YAML content - must be a non-empty string');
        }

        yamlContent = fixUtf8MojibakeIfPresent(yamlContent).replace(/\r\n?/g, '\n');

        return yamlContent
            .split(/^---$/m)
            .map(doc => doc.trim())
            .filter(doc => doc.length > 0)
            .map((docContent, index) => {
                try {
                    const parsed = this.parseYAMLSingleDocument(docContent);
                    if (parsed && typeof parsed === 'object') {
                        parsed._documentIndex = index + 1;
                        return parsed;
                    }
                } catch (error) {
                    console.warn(`Failed to parse document ${index + 1}:`, error.message);
                }
                return null;
            })
            .filter(Boolean);
    }

    /**
     * Parse a single YAML document into nested objects.
     * Supports the subset emitted by CPEE: indentation-based mappings and sequences,
     * block scalars (| and > with chomping indicators), single/double-quoted and
     * multi-line plain scalars.
     * @param {string} yamlDoc - Single YAML document content
     * @returns {Object} Parsed object
     */
    static parseYAMLSingleDocument(yamlDoc) {
        const lines = yamlDoc.replace(/\r\n?/g, '\n').split('\n');
        const documentEnd = lines.findIndex(line => line.trimEnd() === '...');
        const state = { lines: documentEnd === -1 ? lines : lines.slice(0, documentEnd), index: 0 };

        const node = this.parseYAMLNode(state, 0);
        return node && typeof node === 'object' && !Array.isArray(node) ? node : {};
    }

    // ============================================
    // YAML HELPER METHODS
    // ============================================

    static getIndent(line) {
        return line.length - line.trimStart().length;
    }

    static isIgnorableLine(line) {
        const trimmed = line.trim();
        return trimmed === '' || trimmed.startsWith('#');
    }

    static isSequenceItem(trimmed) {
        return trimmed === '-' || trimmed.startsWith('- ');
    }

    /**
     * Advance past blank and comment lines; returns the next content line or null.
     */
    static peekContentLine(state) {
        while (state.index < state.lines.length && this.isIgnorableLine(state.lines[state.index])) {
            state.index++;
        }
        return state.index < state.lines.length ? state.lines[state.index] : null;
    }

    /**
     * Parse the mapping or sequence starting at the next content line,
     * provided it is indented at least minIndent.
     */
    static parseYAMLNode(state, minIndent) {
        const line = this.peekContentLine(state);
        if (line === null) {
            return null;
        }
        const indent = this.getIndent(line);
        if (indent < minIndent) {
            return null;
        }
        return this.isSequenceItem(line.trim())
            ? this.parseYAMLSequence(state, indent)
            : this.parseYAMLMapping(state, indent);
    }

    static parseYAMLMapping(state, indent) {
        const mapping = {};

        for (let line = this.peekContentLine(state); line !== null; line = this.peekContentLine(state)) {
            const lineIndent = this.getIndent(line);
            const trimmed = line.trim();
            if (lineIndent < indent || (lineIndent === indent && this.isSequenceItem(trimmed))) {
                break;
            }

            state.index++;
            const separator = lineIndent === indent ? this.findMappingSeparator(trimmed) : -1;
            if (separator === -1) {
                continue;
            }

            const key = this.parseYAMLKey(trimmed.substring(0, separator));
            const rest = trimmed.substring(separator + 1).trim();
            mapping[key] = this.parseYAMLValue(state, rest, indent);
        }

        return mapping;
    }

    static parseYAMLSequence(state, indent) {
        const sequence = [];

        for (let line = this.peekContentLine(state); line !== null; line = this.peekContentLine(state)) {
            const trimmed = line.trim();
            if (this.getIndent(line) !== indent || !this.isSequenceItem(trimmed)) {
                break;
            }

            const rest = trimmed.substring(1).trim();
            if (rest === '') {
                state.index++;
                sequence.push(this.parseYAMLNode(state, indent + 1));
            } else if (this.isSequenceItem(rest) || (this.findMappingSeparator(rest) !== -1 && !/^["']/.test(rest))) {
                // "- key: value" / "- - item" start a nested node indented at the position of rest
                const itemIndent = indent + trimmed.indexOf(rest);
                state.lines[state.index] = ' '.repeat(itemIndent) + rest;
                sequence.push(this.parseYAMLNode(state, itemIndent));
            } else {
                state.index++;
                sequence.push(this.parseYAMLValue(state, rest, indent));
            }
        }

        return sequence;
    }

    /**
     * Parse the value following "key:" (rest of the line plus any continuation lines).
     * @param {Object} state - Parser state; index points to the line after the key
     * @param {string} rest - Text after the colon on the key line
     * @param {number} indent - Indentation of the key line
     */
    static parseYAMLValue(state, rest, indent) {
        if (rest === '' || rest.startsWith('#')) {
            const next = this.peekContentLine(state);
            if (next !== null && this.getIndent(next) === indent && this.isSequenceItem(next.trim())) {
                return this.parseYAMLSequence(state, indent);
            }
            return this.parseYAMLNode(state, indent + 1);
        }
        if (/^[|>][0-9+-]*(\s+#.*)?$/.test(rest)) {
            return this.parseBlockScalar(state, rest, indent);
        }
        if (rest.startsWith('"') || rest.startsWith("'")) {
            return this.parseQuotedScalar(state, rest);
        }
        return this.parsePlainScalar(state, rest, indent);
    }

    /**
     * Find the colon separating key and value (": " or a trailing ":"), skipping quoted keys.
     * @returns {number} Index of the separator colon, or -1 if the line is not a mapping entry
     */
    static findMappingSeparator(trimmed) {
        let start = 0;
        if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
            const closing = trimmed.indexOf(trimmed[0], 1);
            if (closing === -1) {
                return -1;
            }
            start = closing + 1;
        }
        const inline = trimmed.indexOf(': ', start);
        if (inline !== -1) {
            return inline;
        }
        return trimmed.endsWith(':') && trimmed.length > 1 ? trimmed.length - 1 : -1;
    }

    static parseYAMLKey(rawKey) {
        const key = rawKey.trim();
        if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
            return key.slice(1, -1);
        }
        return key;
    }

    /**
     * Parse a literal (|) or folded (>) block scalar with optional chomping/indentation indicators.
     */
    static parseBlockScalar(state, header, parentIndent) {
        const indicators = header.split(/\s/)[0];
        const folded = indicators[0] === '>';
        const chomping = indicators.includes('-') ? 'strip' : indicators.includes('+') ? 'keep' : 'clip';
        const explicitIndent = indicators.match(/[1-9]/);
        let contentIndent = explicitIndent ? parentIndent + Number(explicitIndent[0]) : null;

        const contentLines = [];
        while (state.index < state.lines.length) {
            const line = state.lines[state.index];
            if (line.trim() === '') {
                contentLines.push(contentIndent !== null && line.length > contentIndent ? line.substring(contentIndent) : '');
                state.index++;
                continue;
            }
            const lineIndent = this.getIndent(line);
            if (contentIndent === null) {
                if (lineIndent <= parentIndent) {
                    break;
                }
                contentIndent = lineIndent;
            }
            if (lineIndent < contentIndent) {
                break;
            }
            contentLines.push(line.substring(contentIndent));
            state.index++;
        }

        let trailingBlankLines = 0;
        while (contentLines.length > 0 && contentLines[contentLines.length - 1] === '') {
            contentLines.pop();
            trailingBlankLines++;
        }

        const body = folded ? this.foldBlockLines(contentLines) : contentLines.join('\n');
        if (chomping === 'strip' || body === '') {
            return body;
        }
        return chomping === 'keep' ? body + '\n'.repeat(trailingBlankLines + 1) : body + '\n';
    }

    static foldBlockLines(contentLines) {
        let result = '';
        contentLines.forEach((line, i) => {
            if (i === 0) {
                result = line;
                return;
            }
            const previous = contentLines[i - 1];
            const isMoreIndented = /^\s/.test(line) || /^\s/.test(previous);
            if (line === '' || previous === '' || isMoreIndented) {
                result += '\n' + line;
            } else {
                result += ' ' + line;
            }
        });
        return result;
    }

    /**
     * Parse a single- or double-quoted scalar that may span multiple lines.
     */
    static parseQuotedScalar(state, rest) {
        const quote = rest[0];
        const segments = [];
        let text = rest.substring(1);

        for (;;) {
            const closing = this.findClosingQuote(text, quote);
            if (closing !== -1) {
                segments.push(text.substring(0, closing));
                break;
            }
            segments.push(text);
            if (state.index >= state.lines.length) {
                break;
            }
            text = state.lines[state.index++].trim();
        }

        const joined = this.foldQuotedSegments(segments, quote === '"');
        return quote === '"' ? this.decodeDoubleQuotedEscapes(joined) : joined.replace(/''/g, "'");
    }

    static findClosingQuote(text, quote) {
        for (let i = 0; i < text.length; i++) {
            if (quote === '"' && text[i] === '\\') {
                i++;
            } else if (text[i] === quote) {
                if (quote === "'" && text[i + 1] === "'") {
                    i++;
                } else {
                    return i;
                }
            }
        }
        return -1;
    }

    /**
     * Join the lines of a quoted scalar: a single line break folds into a space,
     * blank lines become newlines, and a trailing backslash (double-quoted) joins directly.
     */
    static foldQuotedSegments(segments, allowEscapedBreaks) {
        let result = '';
        let pendingNewlines = 0;
        let joinDirectly = false;

        segments.forEach((segment, i) => {
            const isFirst = i === 0;
            const isLast = i === segments.length - 1;
            let text = isFirst ? segment : segment.trimStart();

            if (!isFirst && !isLast && text === '') {
                pendingNewlines++;
                return;
            }
            if (!isLast) {
                text = text.replace(/[ \t]+$/, '');
            }
            if (!isFirst) {
                if (!joinDirectly) {
                    result += pendingNewlines > 0 ? '\n'.repeat(pendingNewlines) : ' ';
                }
                pendingNewlines = 0;
            }

            joinDirectly = false;
            if (allowEscapedBreaks && !isLast && /(^|[^\\])(\\\\)*\\$/.test(text)) {
                text = text.slice(0, -1);
                joinDirectly = true;
            }
            result += text;
        });

        return result;
    }

    static decodeDoubleQuotedEscapes(text) {
        const simpleEscapes = {
            '0': '\0', 'a': '\x07', 'b': '\b', 't': '\t', '\t': '\t', 'n': '\n', 'v': '\v',
            'f': '\f', 'r': '\r', 'e': '\x1B', ' ': ' ', '"': '"', '/': '/', '\\': '\\',
            'N': '\x85', '_': '\xA0', 'L': '\u2028', 'P': '\u2029'
        };
        return text.replace(/\\(x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (match, escape) => {
            if (escape.length > 1) {
                return String.fromCodePoint(parseInt(escape.substring(1), 16));
            }
            return simpleEscapes[escape] ?? escape;
        });
    }

    /**
     * Parse a plain (unquoted) scalar, folding continuation lines indented deeper than the key.
     */
    static parsePlainScalar(state, rest, indent) {
        let text = rest.replace(/\s+#.*$/, '');
        let pendingNewlines = 0;

        while (state.index < state.lines.length) {
            const line = state.lines[state.index];
            if (line.trim() === '') {
                pendingNewlines++;
                state.index++;
                continue;
            }
            if (this.getIndent(line) <= indent || line.trim().startsWith('#')) {
                break;
            }
            text += pendingNewlines > 0 ? '\n'.repeat(pendingNewlines) : ' ';
            text += line.trim().replace(/\s+#.*$/, '');
            pendingNewlines = 0;
            state.index++;
        }

        return this.resolvePlainScalar(text);
    }

    /**
     * Resolve null, boolean, numeric and JSON-compatible flow collection plain scalars;
     * everything else stays a string.
     */
    static resolvePlainScalar(value) {
        if (this.NULL_VALUES.includes(value)) {
            return null;
        }
        if (/^(\[.*\]|\{.*\})$/s.test(value)) {
            try {
                return JSON.parse(value);
            } catch {
                return value;
            }
        }
        if (value === 'true') {
            return true;
        }
        if (value === 'false') {
            return false;
        }
        if (/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(value)) {
            return Number(value);
        }
        return value;
    }
}

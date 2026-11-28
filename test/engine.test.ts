/**
 * Comprehensive unit tests for Brainfuck Language Support & Visual Debugger
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrainfuck } from '../src/interpreter/parser';
import { BrainfuckEngine, ExecutionState } from '../src/interpreter/engine';
import { formatBrainfuckSource, minifyBrainfuckSource } from '../src/interpreter/formatter';
import { getHoverInfo } from '../src/interpreter/hover';
import { compileToIR, FastBrainfuckEngine, IROpType } from '../src/interpreter/ir';

describe('Brainfuck Parser', () => {
  it('should parse instructions and ignore whitespace/comments', () => {
    const code = '++ Hello > - [ < + ] . ,';
    const res = parseBrainfuck(code);
    assert.equal(res.instructions.length, 10);
    assert.equal(res.errors.length, 0);
    assert.equal(res.bracketPairs.get(4), 7);
    assert.equal(res.bracketPairs.get(7), 4);
  });

  it('should report unclosed opening bracket', () => {
    const code = '++ [ > +';
    const res = parseBrainfuck(code);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0].message, /Unclosed loop/);
  });

  it('should report unmatched closing bracket', () => {
    const code = '++ > ] +';
    const res = parseBrainfuck(code);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0].message, /Unmatched closing/);
  });

  it('should warn on empty loop []', () => {
    const code = '+[]';
    const res = parseBrainfuck(code);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0].message, /Empty loop/);
  });
});

describe('Brainfuck Engine', () => {
  it('should execute basic arithmetic and wrapping', () => {
    const engine = new BrainfuckEngine('+');
    engine.step();
    assert.equal(engine.memory[0], 1);

    const wrapEngine = new BrainfuckEngine('-', { cellWrapping: true });
    wrapEngine.step();
    assert.equal(wrapEngine.memory[0], 255);

    const clampUnderflowEngine = new BrainfuckEngine('-', { cellWrapping: false });
    clampUnderflowEngine.step();
    assert.equal(clampUnderflowEngine.memory[0], 0);

    const clampOverflowEngine = new BrainfuckEngine('+', { cellWrapping: false });
    clampOverflowEngine.memory[0] = 255;
    clampOverflowEngine.step();
    assert.equal(clampOverflowEngine.memory[0], 255);
  });

  it('should execute Hello World correctly', () => {
    // Standard Hello World
    const helloWorld = '++++++++[>++++[>++>+++>+++>+<<<<-]>+>+>->>+[<]<-]>>.>---.+++++++..+++.>>.<-.<.+++.------.--------.>>+.>++.';
    const engine = new BrainfuckEngine(helloWorld);
    const res = engine.runBatch(100000);
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.equal(engine.output, 'Hello World!\n');
  });

  it('should support step forward and step backward (time travel)', () => {
    const engine = new BrainfuckEngine('+++>++');
    assert.equal(engine.stepCount, 0);

    engine.step(); // + (cell 0 = 1)
    engine.step(); // + (cell 0 = 2)
    engine.step(); // + (cell 0 = 3)
    engine.step(); // > (ptr = 1)
    engine.step(); // + (cell 1 = 1)
    engine.step(); // + (cell 1 = 2)

    assert.equal(engine.ptr, 1);
    assert.equal(engine.memory[0], 3);
    assert.equal(engine.memory[1], 2);

    // Step backward
    engine.stepBackward(); // undo + (cell 1 = 1)
    assert.equal(engine.memory[1], 1);
    assert.equal(engine.ptr, 1);

    engine.stepBackward(); // undo + (cell 1 = 0)
    assert.equal(engine.memory[1], 0);

    engine.stepBackward(); // undo > (ptr = 0)
    assert.equal(engine.ptr, 0);
    assert.equal(engine.memory[0], 3);
  });

  it('should read input with comma', () => {
    const engine = new BrainfuckEngine(',>,');
    engine.setInput('AB');
    engine.step();
    assert.equal(engine.memory[0], 65); // 'A'
    engine.step();
    assert.equal(engine.ptr, 1);
    engine.step();
    assert.equal(engine.memory[1], 66); // 'B'
  });
});

describe('Brainfuck Formatter & Minifier', () => {
  it('should minify code by removing comments and whitespace', () => {
    const code = '++ Hello\n   [ > + < - ]   World !';
    const min = minifyBrainfuckSource(code);
    assert.equal(min, '++[>+<-]');
  });

  it('should ignore operators and brackets inside line comments when minifying', () => {
    const code = [
      '// Add 5: +++++',
      '; Reset to zero: [-]',
      '/* Block comment with +++ and [-] */',
      '++[>+<-]'
    ].join('\n');
    const min = minifyBrainfuckSource(code);
    assert.equal(min, '++[>+<-]');
  });

  it('should format code with indentation for loops', () => {
    const code = '++[>+<-]';
    const formatted = formatBrainfuckSource(code, 2, true);
    assert.equal(formatted, '++[\n  >+<-\n]\n');
  });

  it('should format code with custom tabSize and tabs', () => {
    const code = '++[>+<-]';
    const formatted = formatBrainfuckSource(code, 4, false);
    assert.equal(formatted, '++[\n\t>+<-\n]\n');
  });
});

describe('Parser Edge Cases & Bug Fixes', () => {
  it('should track line numbers correctly through multiline header comments', () => {
    const code = [
      '[ Header Comment Block',
      '  Line 2 of comment',
      '  Line 3 of comment ]',
      '++',
      ']' // Unmatched bracket on line 4 (0-indexed line 4)
    ].join('\n');
    const res = parseBrainfuck(code);
    assert.equal(res.errors.length, 1);
    assert.equal(res.errors[0].line, 4);
    assert.match(res.errors[0].message, /Unmatched closing/);
  });

  it('should not create an out-of-bounds line index for EOF line comment without newline', () => {
    const code = '++\n// end of file comment without newline';
    const res = parseBrainfuck(code);
    assert.equal(res.instructions.length, 2);
    // Error on unclosed loop should have exact line
    const codeWithErr = '++[\n// eof';
    const resErr = parseBrainfuck(codeWithErr);
    assert.equal(resErr.errors[0].line, 0); // '[' was on line 0
  });

  it('should treat /* */ and // as comments and always treat # as breakpoint instruction', () => {
    const code = [
      '// This is a line comment with +++',
      '/* This is a multi-line',
      '   block comment with [->+<] and ### */',
      '# breakpoint line with trailing space ',
      '++#--'
    ].join('\n');
    const res = parseBrainfuck(code);
    const chars = res.instructions.map(i => i.char).join('');
    assert.equal(chars, '#++#--');
  });

  it('should parse 135,000 character pure Brainfuck program swiftly without crashing', () => {
    const huge = '>'.repeat(50000) + '+'.repeat(30000) + '-'.repeat(30000) + '<'.repeat(25000);
    const t0 = Date.now();
    const res = parseBrainfuck(huge);
    const duration = Date.now() - t0;
    assert.equal(res.instructions.length, 135000);
    assert.equal(res.errors.length, 0);
    assert.ok(duration < 500, `Expected parse time under 500ms, took ${duration}ms`);
  });

  it('should handle nested brackets inside header comments without syntax errors', () => {
    const code = [
      '[ Brainfuck Program: Module [core] - test [nested] info ]',
      '++'
    ].join('\n');
    const res = parseBrainfuck(code);
    assert.equal(res.errors.length, 0);
    assert.equal(res.instructions.length, 2);
    assert.equal(res.instructions[0].char, '+');
    assert.equal(res.instructions[1].char, '+');
  });

  it('should preserve line comments and inline comments containing brackets without corrupting formatting', () => {
    const code = [
      '// Loop description: [ decrements counter ]',
      '++ [',
      '  > + < - // inline comment: [cell 1]',
      ']'
    ].join('\n');
    const formatted = formatBrainfuckSource(code, 2, true);
    assert.ok(formatted.includes('// Loop description: [ decrements counter ]'));
    assert.ok(formatted.includes('// inline comment: [cell 1]'));
    // Should not have split orphan comment lines
    assert.ok(!formatted.includes('decrements counter\n]'));
  });

  it('should respect eofBehavior zero, no-change, and waiting', () => {
    // 1. zero on EOF (default): cleanly terminates an echo loop
    const echoCode = ',[.[-],]';
    const echoEngine = new BrainfuckEngine(echoCode, { eofBehavior: 'zero' });
    echoEngine.setInput('Hi');
    const echoRes = echoEngine.runBatch(10000);
    assert.equal(echoRes.state, ExecutionState.TERMINATED);
    assert.equal(echoEngine.output, 'Hi');

    // 2. no-change on EOF
    const noChangeEngine = new BrainfuckEngine(',,', { eofBehavior: 'no-change' });
    noChangeEngine.setInput('A'); // first comma gets 'A', second comma gets EOF (keeps 'A')
    noChangeEngine.step(); // reads 'A' (65)
    assert.equal(noChangeEngine.memory[0], 65);
    noChangeEngine.step(); // reads EOF with no-change -> cell remains 65
    assert.equal(noChangeEngine.memory[0], 65);

    // 3. waiting on EOF
    const waitingEngine = new BrainfuckEngine(',', { eofBehavior: 'waiting' });
    waitingEngine.setInput('');
    waitingEngine.step();
    assert.equal(waitingEngine.state, ExecutionState.WAITING_INPUT);
  });

  it('should batch-prune history efficiently and allow time-travel after exceeding history limit', () => {
    // A program that executes >1,000 steps using 8-bit wrapping
    // '-' sets cell 0 to 255, then '[>+<-]' runs 255 loop iterations (1,277 total steps)
    const code = '-[>+<-]';
    const engine = new BrainfuckEngine(code, { maxHistoryLength: 100, cellWrapping: true });
    const res = engine.runBatch(5000);
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.ok(engine.stepCount >= 1000);
    assert.ok(engine.canStepBackward());
    const preBackStep = engine.stepCount;
    const steppedBack = engine.stepBackward();
    assert.equal(steppedBack, true);
    assert.equal(engine.stepCount, preBackStep - 1);
  });

  it('should support recordHistory: false for high-performance headless execution', () => {
    const code = '++++++++[>++++[>++>+++>+++>+<<<<-]>+>+>->>+[<]<-]>>.>---.+++++++..+++.>>.<-.<.+++.------.--------.>>+.>++.';
    const engine = new BrainfuckEngine(code, { recordHistory: false });
    assert.equal(engine.recordHistoryEnabled, false);
    const res = engine.runBatch(50000);
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.equal(engine.output, 'Hello World!\n');
    assert.equal(engine.canStepBackward(), false);
    assert.equal(engine.stepBackward(), false);
  });

  it('should handle multi-line /* */ block comments containing brackets and operators without syntax errors', () => {
    const code = [
      '/* Multiline block comment',
      '   with tricky characters: [->+<] and +++ ---',
      '   and nested-looking brackets [ [ [ ] ] ]',
      '*/',
      '++[>+<-]>.'
    ].join('\n');
    const parseRes = parseBrainfuck(code);
    assert.equal(parseRes.errors.length, 0);
    const chars = parseRes.instructions.map(i => i.char).join('');
    assert.equal(chars, '++[>+<-]>.');

    const formatted = formatBrainfuckSource(code);
    assert.ok(formatted.includes('/* Multiline block comment'));
    assert.ok(formatted.includes('++[\n  >+<-\n]'));
  });

  it('should ignore /* */ block comments in visual debugger tapePanel parseCode', () => {
    const fs = require('fs');
    const path = require('path');
    const tapeSrc = fs.readFileSync(path.join(__dirname, '../../src/webview/tapePanel.ts'), 'utf8');
    const match = tapeSrc.match(/function parseCode\(src\) \{([\s\S]*?)\n    function getCharCategoryClass/);
    assert.ok(match, 'parseCode function found in tapePanel.ts');
    const body = match[1].trim().replace(/\}$/, '');
    const parseCode = new Function('src', body);
    const additionCode = fs.readFileSync(path.join(__dirname, '../../examples/addition.bf'), 'utf8');
    const tapeInstructions = parseCode(additionCode);
    const regularRes = parseBrainfuck(additionCode);
    assert.equal(tapeInstructions.length, regularRes.instructions.length);
  });

  it('should accurately calculate column offsets for instructions following /* ... */ block comments', () => {
    // Index 0: '+', index 2..10: '/* abc */', index 12: '+'
    const code = '+ /* abc */ +';
    const res = parseBrainfuck(code);
    assert.equal(res.instructions.length, 2);
    assert.equal(res.instructions[0].line, 0);
    assert.equal(res.instructions[0].col, 0);
    assert.equal(res.instructions[1].line, 0);
    assert.equal(res.instructions[1].col, 12); // exact column 12 of second '+'

    // Hover at line 0, col 12 should find '+' directly
    const hover = getHoverInfo(code, 0, 12);
    assert.ok(hover, 'Hover should be found on instruction following block comment');
    assert.match(hover.title, /\+1/);
  });

  it('should format multi-line block comments with internal brackets [v1.0] without splitting or corrupting indentation', () => {
    const code = [
      '/*',
      'Version [1.0] Release Notes',
      'Important notes: [do not delete]',
      '*/',
      '++[>+<-]'
    ].join('\n');
    const formatted = formatBrainfuckSource(code, 2, true);
    assert.ok(formatted.includes('Version [1.0] Release Notes'));
    assert.ok(formatted.includes('Important notes: [do not delete]'));
    // Code part after block comment must retain clean indentation
    assert.ok(formatted.includes('++[\n  >+<-\n]'));
  });
});

describe('Brainfuck Hover Provider', () => {
  it('should calculate loop bracket matching, depth and inner count for [ and ]', () => {
    const code = '++[\n  >+<-\n]';
    // line 0, col 2 is '['
    const openHover = getHoverInfo(code, 0, 2);
    assert.ok(openHover);
    assert.match(openHover.title, /Loop Start/);
    assert.ok(openHover.details?.some(d => d.includes('Line 3, Col 1')));
    assert.ok(openHover.details?.some(d => d.includes('Depth: **1**')));

    // line 2, col 0 is ']'
    const closeHover = getHoverInfo(code, 2, 0);
    assert.ok(closeHover);
    assert.match(closeHover.title, /Loop End/);
    assert.ok(closeHover.details?.some(d => d.includes('Line 1, Col 3')));
  });

  it('should detect Clear Cell idiom [-]', () => {
    const code = '[-]';
    const hover = getHoverInfo(code, 0, 1); // hovering over '-'
    assert.ok(hover);
    assert.match(hover.title, /Clear Cell/);
    assert.equal(hover.codeSnippet, '*ptr = 0;');
    assert.equal(hover.range.startCol, 0);
    assert.equal(hover.range.endCol, 3);
  });

  it('should detect Move Cell idiom [->+<]', () => {
    const code = '[->+<]';
    const hover = getHoverInfo(code, 0, 3); // hovering over '+'
    assert.ok(hover);
    assert.match(hover.title, /Move \/ Add Cell/);
    assert.equal(hover.range.startCol, 0);
    assert.equal(hover.range.endCol, 6);
  });

  it('should detect Copy Cell idiom forward [->+>+<<] and reverse [-<+<+>>]', () => {
    const forwardCode = '[->+>+<<]';
    const forwardHover = getHoverInfo(forwardCode, 0, 3);
    assert.ok(forwardHover);
    assert.match(forwardHover.title, /Copy Cell/);
    assert.equal(forwardHover.codeSnippet, 'ptr[1] += *ptr; ptr[2] += *ptr; *ptr = 0;');

    const reverseCode = '[-<+<+>>]';
    const reverseHover = getHoverInfo(reverseCode, 0, 3);
    assert.ok(reverseHover);
    assert.match(reverseHover.title, /Copy Cell/);
    assert.equal(reverseHover.codeSnippet, 'ptr[-1] += *ptr; ptr[-2] += *ptr; *ptr = 0;');
  });

  it('should calculate run-length value adjustment (+/-) with ASCII and Hex', () => {
    // 7 '+' increments
    const code = '+++++++';
    const hover = getHoverInfo(code, 0, 3);
    assert.ok(hover);
    assert.match(hover.title, /\+7/);
    assert.ok(hover.details?.some(d => d.includes('Hex Equivalent (mod 256): `0x07`')));
    assert.ok(hover.details?.some(d => d.includes('\\a')));

    // 65 '+' increments -> 'A'
    const codeA = '+'.repeat(65);
    const hoverA = getHoverInfo(codeA, 0, 10);
    assert.ok(hoverA);
    assert.ok(hoverA.details?.some(d => d.includes("'A'")));
  });

  it('should calculate run-length pointer shift (>/<)', () => {
    const code = '>>>';
    const hover = getHoverInfo(code, 0, 1);
    assert.ok(hover);
    assert.match(hover.title, /\+3/);
    assert.ok(hover.description.includes('right'));
  });

  it('should provide hover info for I/O and Breakpoint instructions', () => {
    const code = '. , #';
    const dotHover = getHoverInfo(code, 0, 0);
    assert.ok(dotHover);
    assert.match(dotHover.title, /Output Byte/);

    const commaHover = getHoverInfo(code, 0, 2);
    assert.ok(commaHover);
    assert.match(commaHover.title, /Input Byte/);

    const bpHover = getHoverInfo(code, 0, 4);
    assert.ok(bpHover);
    assert.match(bpHover.title, /Breakpoint/);
  });

  it('should provide hover info for line comments and block comments', () => {
    const code = [
      '++ // Line comment here',
      '/* Block comment',
      '   spanning lines */'
    ].join('\n');

    const lineCommentHover = getHoverInfo(code, 0, 6);
    assert.ok(lineCommentHover);
    assert.match(lineCommentHover.title, /Line Comment/);

    const blockCommentHover = getHoverInfo(code, 1, 4);
    assert.ok(blockCommentHover);
    assert.match(blockCommentHover.title, /Block Comment/);
  });

  it('should return null when hovering on whitespace or out of bounds', () => {
    const code = '++   --';
    assert.equal(getHoverInfo(code, 0, 3), null);
    assert.equal(getHoverInfo(code, 5, 0), null);
  });
});

describe('Brainfuck IR & Optimization Engine', () => {
  it('should contract consecutive + and - into single ADD operations (RLE)', () => {
    const parsed = parseBrainfuck('+++++---'); // net +2
    const ir = compileToIR(parsed.instructions, true);
    assert.equal(ir.length, 1);
    assert.equal(ir[0].type, IROpType.ADD);
    assert.equal(ir[0].value, 2);
  });

  it('should contract consecutive > and < into single MOVE operations (RLE)', () => {
    const parsed = parseBrainfuck('>>>><<'); // net +2
    const ir = compileToIR(parsed.instructions, true);
    assert.equal(ir.length, 1);
    assert.equal(ir[0].type, IROpType.MOVE);
    assert.equal(ir[0].value, 2);
  });

  it('should fold clear loops [-] and [+] into a single SET 0 operation', () => {
    const parsedMinus = parseBrainfuck('[-]+++');
    const irMinus = compileToIR(parsedMinus.instructions, true);
    assert.equal(irMinus[0].type, IROpType.SET);
    assert.equal(irMinus[0].value, 0);
    assert.equal(irMinus[1].type, IROpType.ADD);
    assert.equal(irMinus[1].value, 3);

    const parsedPlus = parseBrainfuck('[+]');
    const irPlus = compileToIR(parsedPlus.instructions, true);
    assert.equal(irPlus[0].type, IROpType.SET);
    assert.equal(irPlus[0].value, 0);
  });

  it('should fold scan loops [>] and [<] into SCAN operations', () => {
    const parsedRight = parseBrainfuck('[>]');
    const irRight = compileToIR(parsedRight.instructions, true);
    assert.equal(irRight.length, 1);
    assert.equal(irRight[0].type, IROpType.SCAN);
    assert.equal(irRight[0].value, 1);

    const parsedLeft = parseBrainfuck('[<]');
    const irLeft = compileToIR(parsedLeft.instructions, true);
    assert.equal(irLeft.length, 1);
    assert.equal(irLeft[0].type, IROpType.SCAN);
    assert.equal(irLeft[0].value, -1);
  });

  it('should fold multiplication and transfer loops [->+<] and [->+++<]', () => {
    const parsed = parseBrainfuck('[->+++<]');
    const ir = compileToIR(parsed.instructions, true);
    assert.equal(ir.length, 2);
    assert.equal(ir[0].type, IROpType.ADD_MULT);
    assert.deepEqual(ir[0].multTargets, [{ offset: 1, factor: 3 }]);
    assert.equal(ir[1].type, IROpType.SET);
    assert.equal(ir[1].value, 0);
  });

  it('should execute Hello World correctly with FastBrainfuckEngine', () => {
    const code = '++++++++[>++++[>++>+++>+++>+<<<<-]>+>+>->>+[<]<-]>>.>---.+++++++..+++.>>.<-.<.+++.------.--------.>>+.>++.';
    const fastEngine = new FastBrainfuckEngine(code);
    const res = fastEngine.execute();
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.equal(fastEngine.output, 'Hello World!\n');
    assert.ok(res.ops < 500);
  });

  it('should execute addition and multiplication accurately in FastBrainfuckEngine', () => {
    // Cell 0: 6, Cell 1: 7 -> Cell 1 should become 42 via [->+++++++<]
    const code = '++++++[->+++++++<]>';
    const engine = new FastBrainfuckEngine(code);
    const res = engine.execute();
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.equal(engine.memory[1], 42);
    assert.equal(engine.memory[0], 0);
  });

  it('should respect cellWrapping in FastBrainfuckEngine', () => {
    const wrapEngine = new FastBrainfuckEngine('-', { cellWrapping: true });
    wrapEngine.execute();
    assert.equal(wrapEngine.memory[0], 255);

    const clampEngine = new FastBrainfuckEngine('-', { cellWrapping: false });
    clampEngine.execute();
    assert.equal(clampEngine.memory[0], 0);
  });

  it('should handle I/O and interactive input correctly in FastBrainfuckEngine', () => {
    const echoEngine = new FastBrainfuckEngine(',.,.');
    echoEngine.setInput('OK');
    const res = echoEngine.execute();
    assert.equal(res.state, ExecutionState.TERMINATED);
    assert.equal(echoEngine.output, 'OK');
  });

  it('should detect infinite scan loop safely and report error when no zero cell exists in FastBrainfuckEngine', () => {
    // Tape of 100 cells, all non-zero (filled with 1s)
    const scanEngine = new FastBrainfuckEngine('[>]', { tapeSize: 100 });
    scanEngine.memory.fill(1); // No 0 cell anywhere on the tape

    const batch = scanEngine.runBatch(500);
    assert.equal(batch.state, ExecutionState.ERROR);
    assert.equal(scanEngine.state, ExecutionState.ERROR);
    assert.ok(scanEngine.errorMessage?.includes('infinite loop detected'));
  });

  it('should find zero cell accurately during scan loop in FastBrainfuckEngine', () => {
    const scanEngine = new FastBrainfuckEngine('[>]', { tapeSize: 100 });
    scanEngine.memory.fill(1);
    scanEngine.memory[42] = 0; // Target zero cell at index 42

    const batch = scanEngine.runBatch(500);
    assert.equal(batch.state, ExecutionState.TERMINATED);
    assert.equal(scanEngine.ptr, 42);
  });

  it('should reset FastBrainfuckEngine state correctly via reset()', () => {
    const engine = new FastBrainfuckEngine('+++>++');
    engine.execute();
    assert.equal(engine.memory[0], 3);
    assert.equal(engine.memory[1], 2);
    assert.equal(engine.state, ExecutionState.TERMINATED);

    engine.reset();
    assert.equal(engine.memory[0], 0);
    assert.equal(engine.memory[1], 0);
    assert.equal(engine.ptr, 0);
    assert.equal(engine.ip, 0);
    assert.equal(engine.state, ExecutionState.PAUSED);
    assert.equal(engine.errorMessage, undefined);
  });
});

describe('Built-in Examples', () => {
  it('should parse and execute hello_world.bf correctly', () => {
    const fs = require('fs');
    const path = require('path');
    const code = fs.readFileSync(path.join(__dirname, '../../examples/hello_world.bf'), 'utf8');
    const parseRes = parseBrainfuck(code);
    assert.equal(parseRes.errors.length, 0);

    const fastEngine = new FastBrainfuckEngine(parseRes);
    const execRes = fastEngine.execute();
    assert.equal(execRes.state, ExecutionState.TERMINATED);
    assert.equal(fastEngine.output, 'Hello World!\n');
  });

  it('should parse and execute addition.bf correctly (3 + 4 = 7)', () => {
    const fs = require('fs');
    const path = require('path');
    const code = fs.readFileSync(path.join(__dirname, '../../examples/addition.bf'), 'utf8');
    const parseRes = parseBrainfuck(code);
    assert.equal(parseRes.errors.length, 0);

    // Default: 3 + 4 = 7
    const engine1 = new FastBrainfuckEngine(parseRes);
    const res1 = engine1.execute();
    assert.equal(res1.state, ExecutionState.TERMINATED);
    assert.equal(engine1.output, '7\n');

    // Test with modified operands: 7 + 8 = 15 (two-digit carry)
    const code15 = code
      .replace('// Step 1: Initialize Cell 0 = 3 (First number)\n+++', '+++++++')
      .replace('// Step 2: Initialize Cell 1 = 4 (Second number)\n> ++++', '> ++++++++');
    const parseRes15 = parseBrainfuck(code15);
    const engine2 = new FastBrainfuckEngine(parseRes15);
    const res2 = engine2.execute();
    assert.equal(res2.state, ExecutionState.TERMINATED);
    assert.equal(engine2.output, '15\n');

    // Test with 9 + 9 = 18 (maximum single-digit carry)
    const code18 = code
      .replace('// Step 1: Initialize Cell 0 = 3 (First number)\n+++', '+++++++++')
      .replace('// Step 2: Initialize Cell 1 = 4 (Second number)\n> ++++', '> +++++++++');
    const parseRes18 = parseBrainfuck(code18);
    const engine3 = new FastBrainfuckEngine(parseRes18);
    const res3 = engine3.execute();
    assert.equal(res3.state, ExecutionState.TERMINATED);
    assert.equal(engine3.output, '18\n');
  });

  it('should parse and execute echo.bf with input correctly', () => {
    const fs = require('fs');
    const path = require('path');
    const code = fs.readFileSync(path.join(__dirname, '../../examples/echo.bf'), 'utf8');
    const parseRes = parseBrainfuck(code);
    assert.equal(parseRes.errors.length, 0);

    const fastEngine = new FastBrainfuckEngine(parseRes, { input: 'BrainfuckIDE\n' });
    const execRes = fastEngine.execute();
    assert.equal(execRes.state, ExecutionState.TERMINATED);
    assert.equal(fastEngine.output, 'BrainfuckIDE\n');
  });
});

describe('Brainfuck TextMate Grammar & Comment Highlighting', () => {
  it('should ensure comment lines and blocks do not fragment on Brainfuck symbols', () => {
    const fs = require('fs');
    const path = require('path');
    const grammarPath = path.join(__dirname, '../../syntaxes/brainfuck.tmLanguage.json');
    const grammar = JSON.parse(fs.readFileSync(grammarPath, 'utf8'));

    assert.equal(grammar.scopeName, 'source.brainfuck');

    // Verify comment line patterns exist for double slash and semicolon
    const linePatterns = grammar.repository['comment-line']?.patterns || [];
    assert.ok(linePatterns.some((p: any) => p.name === 'comment.line.double-slash.brainfuck' && p.match === '//.*$'));
    assert.ok(linePatterns.some((p: any) => p.name === 'comment.line.semicolon.brainfuck' && p.match === ';.*$'));

    // Verify fallback comments pattern excludes ;, /, \r, \n, \t, and space so comments are not preempted
    const commentsPatterns = grammar.repository['comments']?.patterns || [];
    const fallback = commentsPatterns[commentsPatterns.length - 1]?.match || '';
    assert.ok(fallback.includes(';'), 'fallback comment pattern must exclude ;');
    assert.ok(fallback.includes('/'), 'fallback comment pattern must exclude /');
    assert.ok(fallback.includes(' '), 'fallback comment pattern must exclude whitespace');
  });
});

describe('Brainfuck Streaming I/O and Dynamic Input', () => {
  it('should stream output characters in real-time via onOutput in BrainfuckEngine', () => {
    const chars: string[] = [];
    const engine = new BrainfuckEngine('+[.+]#', {
      tapeSize: 10,
      onOutput: (ch) => chars.push(ch)
    });

    // Run until breakpoint '#'
    while (engine.state !== ExecutionState.TERMINATED && engine.state !== ExecutionState.PAUSED) {
      engine.step();
    }

    assert.ok(chars.length > 0);
    assert.equal(chars.join(''), engine.output);
  });

  it('should stream output characters in real-time via onOutput in FastBrainfuckEngine', () => {
    const chars: string[] = [];
    const engine = new FastBrainfuckEngine('+[.+]#', {
      tapeSize: 10,
      onOutput: (ch) => chars.push(ch)
    });

    engine.runBatch(500);
    assert.ok(chars.length > 0);
    assert.equal(chars.join(''), engine.output);
  });

  it('should pause on WAITING_INPUT and resume after appendInput in BrainfuckEngine', () => {
    // Read 2 characters and echo them
    const engine = new BrainfuckEngine(',.,.', {
      eofBehavior: 'waiting'
    });

    // Step until comma waiting for input
    engine.step();
    assert.equal(engine.state, ExecutionState.WAITING_INPUT);

    // Provide first char 'A'
    engine.appendInput('A');
    engine.step(); // reads 'A'
    engine.step(); // prints 'A'
    assert.equal(engine.output, 'A');

    // Next comma waits for second char
    engine.step();
    assert.equal(engine.state, ExecutionState.WAITING_INPUT);

    // Provide second char 'B'
    engine.appendInput('B');
    engine.step(); // reads 'B'
    engine.step(); // prints 'B'
    assert.equal(engine.output, 'AB');
    assert.equal(engine.state, ExecutionState.TERMINATED);
  });

  it('should pause on WAITING_INPUT and resume after appendInput in FastBrainfuckEngine', () => {
    // Read 2 characters and echo them
    const engine = new FastBrainfuckEngine(',.,.', {
      eofBehavior: 'waiting'
    });

    const res1 = engine.runBatch(100);
    assert.equal(res1.state, ExecutionState.WAITING_INPUT);

    // Append 'X'
    engine.appendInput('X');
    const res2 = engine.runBatch(100);
    assert.equal(engine.output, 'X');
    assert.equal(res2.state, ExecutionState.WAITING_INPUT);

    // Append 'Y'
    engine.appendInput('Y');
    const res3 = engine.runBatch(100);
    assert.equal(engine.output, 'XY');
    assert.equal(res3.state, ExecutionState.TERMINATED);
  });
});



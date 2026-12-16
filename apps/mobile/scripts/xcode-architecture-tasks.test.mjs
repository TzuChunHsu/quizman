import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { countArchitectureTasks } from './xcode-architecture-tasks.mjs';

test('counts Xcode C-family and Swift compile task headers separately for each architecture', async () => {
  const log = Readable.from([
    'CompileC /tmp/build/normal/arm64/a.o /tmp/a.mm normal arm64 objective-c++\r\n',
    'SwiftCompile normal x86_64 /tmp/B.swift (in target Test from project Test)\n',
    '  SwiftCompile normal arm64 /tmp/C.swift\n',
    'CompileC /tmp/d.o /tmp/d.cpp normal x86_64 c++\n',
  ]);
  assert.deepEqual(await countArchitectureTasks(log), {
    CompileC: { arm64: 1, x86_64: 1 },
    SwiftCompile: { arm64: 1, x86_64: 1 },
  });
});

test('outside of compile headers, never infers architecture from commands, paths, or warnings', async () => {
  const log = Readable.from([
    '    clang -arch arm64 -target x86_64-apple-ios-simulator\n',
    'SwiftDriver QuizMan normal arm64\n',
    'warning: CompileC normal arm64\n',
    'CompileC /tmp/normal arm64/foo.o /tmp/a.mm normal arm64e objective-c++\n',
    'SwiftCompile normal\n',
    '\n',
  ]);
  assert.deepEqual(await countArchitectureTasks(log), {
    CompileC: { arm64: 0, x86_64: 0 },
    SwiftCompile: { arm64: 0, x86_64: 0 },
  });
});

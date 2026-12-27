#!/usr/bin/env node
'use strict';
const argv = process.argv.slice(2);
if (argv[0] === 'hook' && require('../lib/hook').isCall(argv, process.stdin.isTTY)) {
  require('../lib/hook').main(argv[1], argv[2], argv[3]);
} else {
  process.exitCode = require('../lib/cli').main(argv);
}

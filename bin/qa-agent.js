#!/usr/bin/env node
import { main } from '../src/cli.js';

main().then((code) => { process.exitCode = code; }).catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 2;
});

#!/usr/bin/env node
import { run } from './cli/run.js';

run(process.argv.slice(2), process.cwd(), console.log, console.error)
  .then((status) => {
    process.exitCode = status;
  })
  .catch((error: unknown) => {
    console.error(String(error));
    process.exitCode = 1;
  });

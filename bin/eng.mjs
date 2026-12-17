#!/usr/bin/env node
// eng: the Slaytek Systems engineering standard. It scans a repo's files against the three domain graphs, and prints
// those graphs. It runs no check, command, git read or network read, and parses no source code. lib/cli.mjs holds the
// commands; this runs them with the process's arguments, folder, HOME and clock.
import { main } from '../lib/cli.mjs';

process.exitCode = main(process.argv.slice(2));

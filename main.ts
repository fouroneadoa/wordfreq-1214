// Entrypoint for the word-frequency solver: the grader runs this file,
// and all counting logic lives in the sibling ES module loaded below.
// Keeping this shim authored and explicit makes the entry surface clear.
import './main.mjs';
// The imported module reads MAKEFUN_INPUT_DIR and writes the top-10
// word-frequency result to MAKEFUN_OUTPUT_DIR when it executes.
// No arguments are forwarded; environment variables carry the paths.

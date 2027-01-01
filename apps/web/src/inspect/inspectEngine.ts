/**
 * What Inspect PDF needs to look into a PDF and to read its text. It is loaded as one
 * file when the tool first gets a PDF, so that nothing has to be requested after that.
 */
export { extractPdfText } from "@localfiles/pdf/text";
export { default as InspectWorker } from "./inspectWorker?worker&inline";

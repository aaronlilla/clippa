/**
 * Side-effect import: registers all pipeline job handlers with the queue.
 * Import this module once at main-process startup (see src/main/index.ts).
 */
import './ingest'
import './download'
import './probe'
import './audio'
import './frames'
import './scene'
import './transcribe'
import './ocr'
import './signal'
import './event_build'
import './export'

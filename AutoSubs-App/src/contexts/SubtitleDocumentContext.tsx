import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { Subtitle, Speaker, Settings } from '@/types';
import { useResolve } from '@/contexts/ResolveContext';
import { useAdobe } from '@/contexts/AdobeContext';
import { useIntegration, type Integration } from '@/contexts/IntegrationContext';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { downloadDir, basename } from '@tauri-apps/api/path';
import { toast } from "@ui-sdk/react/toast";
import i18n from '@/i18n';
import {
  generateSubtitleDocumentFilename,
  resolveSubtitleDocumentFilename,
  readSubtitleDocument,
  saveSubtitleDocument,
  updateSubtitleDocument,
  type TranscriptSourceType,
} from '@/lib/file-utils';
import { reformatSubtitles as rustReformatSubtitles } from '@/api/formatting-api';
import { parseSrt } from '@/lib/srt-utils';
import {
  buildSubtitleExportContent,
  subtitleExportDialogOptions,
  type SubtitleExportFormat,
} from '@/lib/export-file';
import {
  canExportSubtitles,
  subtitleDocumentSourceName,
  subtitleExportBaseName,
  subtitleExportWritePath,
  writeJsonTranscriptExport,
} from '@/lib/subtitle-export';
import { loadFontForLanguage } from '@/lib/font-loader';
import { preserveSubtitleEdits } from '@/lib/subtitle-edits';
import {
  pickFormatSettings,
  readStoredFormatSettings,
  type FormatSettings,
} from '@/lib/format-settings';
import { toFormattingOptions } from '@/lib/format-options';

function getTranscriptSourceType(
  audioInputMode: "file" | "timeline",
  integration: Integration | undefined
): TranscriptSourceType {
  if (integration === "standalone") return "standalone";
  if (audioInputMode === "file") return "standalone";
  switch (integration) {
    case "premiere":
      return "premiere";
    case "aftereffects":
      return "aftereffects";
    case "davinci":
      return "resolve";
    default:
      return "unknown";
  }
}

export interface SubtitleDocumentContextType {
  subtitles: Subtitle[];
  speakers: Speaker[];
  markIn: number;
  currentSubtitleDocumentFilename: string | null;
  /**
   * Human-meaningful name of what was transcribed — the source audio filename
   * in standalone mode, the timeline name otherwise. Null when unknown, in
   * which case callers should fall back to the document filename.
   */
  currentSubtitleDocumentSourceName: string | null;
  /** Language stored with the open transcript, as passed to reformatting. */
  subtitleLanguage: string | undefined;
  setSubtitles: (subtitles: Subtitle[]) => void;
  setSpeakers: (speakers: Speaker[]) => void;
  setCurrentSubtitleDocumentFilename: (filename: string | null) => void;
  updateSpeakers: (newSpeakers: Speaker[]) => Promise<void>;
  updateSubtitles: (newSubtitles: Subtitle[], filename?: string) => Promise<void>;
  flushPendingSubtitleSave: () => Promise<void>;
  processTranscriptionResults: (transcript: any, settings: Settings, fileInput: string | null, timelineId: string) => Promise<string>;
  saveTranscriptionResult: (transcript: any, settings: Settings, fileInput: string | null, timelineId: string) => Promise<SavedTranscription>;
  /**
   * The Format settings the open transcript was made with, or null when it
   * predates them being stored (or was imported from an SRT).
   */
  documentFormatSettings: FormatSettings | null;
  /** Bumped after each reformat, so the list can keep its place. */
  reformatGeneration: number;
  /** Bumped by every manual edit to the open transcript's subtitles or speakers. */
  editGeneration: number;
  /** Re-lay out the open transcript with these settings, keeping manual corrections. */
  /** Pass a filename to reformat a transcript that isn't open (a batch). */
  reformatSubtitles: (format: FormatSettings, filename?: string | null) => Promise<void>;
  /** A transcript's text and format as stored (the open one by default), to restore with Undo. */
  captureDocumentSnapshot: (filename?: string | null) => Promise<SubtitleDocumentSnapshot | null>;
  restoreDocumentSnapshot: (snapshot: SubtitleDocumentSnapshot) => Promise<void>;
  exportSubtitlesAs: (format: SubtitleExportFormat, subtitles?: Subtitle[], speakers?: Speaker[]) => Promise<void>;
  importSubtitles: (settings: Settings, fileInput: string | null, timelineId: string) => Promise<void>;
  loadSubtitles: (audioInputMode: "file" | "timeline", fileInput: string | null, timelineId: string) => Promise<void>;
  openStoredSubtitleDocument: (filename: string, transcript: any) => void;
  closeDeletedSubtitleDocument: (filename: string) => void;
}

export interface SavedTranscription {
  filename: string;
  sourceName: string | null;
  segments: Subtitle[];
  speakers: Speaker[];
  formatSettings: FormatSettings;
}

export interface SubtitleDocumentSnapshot {
  filename: string;
  segments: Subtitle[];
  editedSegments: Subtitle[] | null;
  formatSettings: FormatSettings | null;
}

/** Exported for the dev gallery, which feeds the subtitle list sample data. */
export const SubtitleDocumentContext = createContext<SubtitleDocumentContextType | null>(null);

export function SubtitleDocumentProvider({ children }: { children: React.ReactNode }) {
  const [subtitles, setSubtitles] = useState<Subtitle[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [markIn, setMarkIn] = useState(0);
  const [currentSubtitleDocumentFilename, setCurrentSubtitleDocumentFilename] = useState<string | null>(null);
  const [currentSubtitleDocumentSourceName, setCurrentSubtitleDocumentSourceName] = useState<string | null>(null);
  const [subtitleLanguage, setSubtitleLanguage] = useState<string | undefined>(undefined);
  const [documentFormatSettings, setDocumentFormatSettings] = useState<FormatSettings | null>(null);
  const [reformatGeneration, setReformatGeneration] = useState(0);
  const [editGeneration, setEditGeneration] = useState(0);

  // Prefer the source audio file's name, else the timeline it came from.
  // Deliberately excludes `displayName`, which falls back to the generated
  // document filename and would surface an id like `example__tr_2026…`.
  const documentFilenameRef = useRef(currentSubtitleDocumentFilename);
  documentFilenameRef.current = currentSubtitleDocumentFilename;

  // Debounce subtitle file writes to prevent concurrent read-parse-stringify-write
  // cycles from accumulating in the V8 heap when the user types quickly.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ subtitles: Subtitle[]; filename: string } | null>(null);
  // Export reads these after the save dialog closes. They are used only when
  // the same document is still open, so a different transcript cannot mix in.
  const subtitlesRef = useRef(subtitles);
  const speakersRef = useRef(speakers);
  subtitlesRef.current = subtitles;
  speakersRef.current = speakers;
  const { timelineInfo: resolveTimeline } = useResolve();
  const { timelineInfo: adobeTimeline } = useAdobe();
  const { selectedIntegration } = useIntegration();
  const isAdobeActive = selectedIntegration === "premiere" || selectedIntegration === "aftereffects";
  const timelineInfo = isAdobeActive ? adobeTimeline : resolveTimeline;

  // Load subtitles when timelineId or fileInput changes
  const loadSubtitles = useCallback(async (audioInputMode: "file" | "timeline", fileInput: string | null, timelineId: string) => {
    const filename = await resolveSubtitleDocumentFilename(audioInputMode === "file", fileInput, timelineId);
    if (filename && filename.length > 0) {
      console.log("Loading subtitles:", filename);
      const transcript = await readSubtitleDocument(filename);
      if (transcript) {
        console.log("Transcript loaded:", transcript);
        setCurrentSubtitleDocumentFilename(filename);
        setCurrentSubtitleDocumentSourceName(subtitleDocumentSourceName(transcript));
        setSubtitleLanguage(transcript.language);
        setMarkIn(transcript.mark_in);
        setSubtitles(transcript.segments || []);
        setSpeakers(transcript.speakers || []);
        setDocumentFormatSettings(readStoredFormatSettings(transcript.formatSettings));
        loadFontForLanguage(transcript.language);
      } else {
        console.warn("No transcript found for:", filename);
        setCurrentSubtitleDocumentFilename(null);
        setCurrentSubtitleDocumentSourceName(null);
        setSubtitleLanguage(undefined);
        setSubtitles([]);
        setSpeakers([]);
        setDocumentFormatSettings(null);
      }
    } else {
      console.log("No matching transcript found");
      setCurrentSubtitleDocumentFilename(null);
      setCurrentSubtitleDocumentSourceName(null);
      setSubtitleLanguage(undefined);
      setSubtitles([]);
      setSpeakers([]);
      setDocumentFormatSettings(null);
    }
  }, []);

  async function updateSpeakers(newSpeakers: Speaker[]) {
    console.log("Updating speakers:", newSpeakers);
    setSpeakers(newSpeakers);
    setEditGeneration((n) => n + 1);

    try {
      if (currentSubtitleDocumentFilename) {
        await updateSubtitleDocument(currentSubtitleDocumentFilename, {
          speakers: newSpeakers
        });
        console.log('Speakers updated in both UI and file');
      }
    } catch (error) {
      console.error('Failed to update speakers in file:', error);
    }
  }

  // Flush any pending debounced subtitle save immediately. Call before any
  // operation that requires the on-disk file to be current (add to timeline,
  // reformat, export).
  const flushPendingSubtitleSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    try {
      await updateSubtitleDocument(pending.filename, { subtitles: pending.subtitles });
    } catch (error) {
      console.error('Failed to flush pending subtitle save:', error);
    }
  }, []);

  // Function to update a specific subtitle
  const updateSubtitles = useCallback(async (newSubtitles: Subtitle[], filename?: string) => {
    // Update the local subtitles state immediately for responsive UI.
    setSubtitles(newSubtitles);
    setEditGeneration((n) => n + 1);

    const targetFilename = filename ?? currentSubtitleDocumentFilename;
    if (!targetFilename) return;

    // Debounce the file write. Each updateSubtitleDocument call reads the full
    // document (including originalSegments + word timing data), parses it, and
    // re-serialises it. On a large transcript this can be several MB of JSON.
    // Calling it on every keystroke without debouncing causes many concurrent
    // read-parse-write cycles to pile up in the V8 heap, which can trigger an
    // Out of Memory crash in WebView2.
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }
    pendingSaveRef.current = { subtitles: newSubtitles, filename: targetFilename };
    saveTimerRef.current = setTimeout(async () => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      if (!pending) return;
      pendingSaveRef.current = null;
      try {
        await updateSubtitleDocument(pending.filename, { subtitles: pending.subtitles });
        console.log('Subtitle saved to file (debounced)');
      } catch (error) {
        console.error('Failed to update subtitle in file:', error);
      }
    }, 500);
  }, [currentSubtitleDocumentFilename]);

  /**
   * Processes transcription results
   */
  /**
   * Save a finished transcription as a transcript, without opening it. A batch
   * saves each file this way, so a file finishing doesn't take over the screen.
   */
  const saveTranscriptionResult = async (
    transcript: any,
    settings: Settings,
    fileInput: string | null,
    timelineId: string,
  ): Promise<SavedTranscription> => {
    const isFile = settings.audioInputMode === "file";
    const filename = generateSubtitleDocumentFilename(
      isFile,
      fileInput,
      timelineId,
      isFile ? undefined : timelineInfo?.name,
    );
    const sourceFileName = isFile && fileInput ? fileInput.split(/[/\\]/).pop() || undefined : undefined;

    // Content formatting (case, punctuation, censoring) is already applied by the
    // Rust backend during transcription, so no post-processing is needed here;
    // only record which Format settings it used.
    const formatSettings = pickFormatSettings(settings);
    const { segments, speakers } = await saveSubtitleDocument(transcript, filename, {
      formatSettings,
      metadata: {
        sourceType: getTranscriptSourceType(settings.audioInputMode, selectedIntegration),
        displayName: isFile
          ? (sourceFileName?.replace(/\.[^/.\\]+$/, '') || 'transcript')
          : timelineInfo?.name || 'transcript',
        timelineId: isFile ? undefined : timelineId,
        timelineName: isFile ? undefined : timelineInfo?.name,
        sourceFilePath: isFile ? fileInput || undefined : undefined,
        sourceFileName,
      }
    });
    console.log("Transcript saved to:", filename);
    return {
      filename,
      sourceName: isFile ? sourceFileName ?? null : timelineInfo?.name || null,
      segments,
      speakers,
      formatSettings,
    };
  };

  /** Save a finished transcription and open it. */
  const processTranscriptionResults = async (
    transcript: any,
    settings: Settings,
    fileInput: string | null,
    timelineId: string
  ): Promise<string> => {
    const saved = await saveTranscriptionResult(transcript, settings, fileInput, timelineId);
    setCurrentSubtitleDocumentFilename(saved.filename);
    setCurrentSubtitleDocumentSourceName(saved.sourceName);
    setSpeakers(saved.speakers);
    setSubtitles(saved.segments);
    setSubtitleLanguage(transcript?.language);
    setDocumentFormatSettings(saved.formatSettings);
    console.log("Subtitle list updated with", saved.segments.length, "subtitles");

    // Ensure the font for the detected transcription language is registered
    // (important when settings.language === "auto").
    loadFontForLanguage(transcript?.language);

    return saved.filename;
  };

  // Reformats can be requested faster than they finish; only the newest one
  // may land, or a slow earlier result could overwrite a later one.
  const reformatRequestRef = useRef(0);

  const reformatSubtitles = async (
    format: FormatSettings,
    targetFilename: string | null = documentFilenameRef.current,
  ) => {
    const filename = targetFilename;
    if (!filename) return;
    // Only reformats of the open transcript race each other (live edits);
    // other transcripts (a batch) are reformatted one after another.
    const isOpenDocument = filename === documentFilenameRef.current;
    const request = isOpenDocument ? ++reformatRequestRef.current : 0;
    await flushPendingSubtitleSave();
    const transcript = await readSubtitleDocument(filename);
    if (!transcript) {
      throw new Error("Failed to read transcript");
    }

    const source: Subtitle[] = transcript.editedSegments ?? transcript.originalSegments ?? transcript.segments ?? [];
    // Normalize engine tokens without content formatting so unchanged words
    // keep their original spelling, punctuation and timing. Compare the saved
    // display text with its word tokens to recover manual corrections.
    const normalizedSource = await rustReformatSubtitles(source, {
      language: transcript.language,
      mediaEnd: transcript.mediaEnd,
      textDensity: 'custom',
      customMaxCharsPerLine: 100000,
      maxLines: 1,
      textCase: 'none',
      removePunctuation: false,
      censoredWords: [],
    });
    const editedSource = preserveSubtitleEdits(normalizedSource, transcript.segments ?? [], transcript.language);

    // Single Rust call applies BOTH structural splitting and content formatting
    // (case, punctuation removal, censoring) in one pass. We pass the transcript's
    // stored language (the detected / output language at transcription time) so
    // Rust's language-aware profile selection (CPL, function words, kinsoku, etc.)
    // stays consistent. If missing, Rust falls back to the Latin default.
    const segments = await rustReformatSubtitles(
      editedSource.segments,
      toFormattingOptions(format, { language: transcript.language, mediaEnd: transcript.mediaEnd }),
    );

    // A newer request, or a switch to another transcript, supersedes this one.
    if (isOpenDocument && (request !== reformatRequestRef.current || documentFilenameRef.current !== filename)) return;

    // Keep the raw transcription intact and persist corrections separately so
    // another reformat (including after reopening the app) retains them.
    await updateSubtitleDocument(filename, {
      subtitles: segments,
      editedSegments: editedSource.changed ? editedSource.segments : undefined,
      formatSettings: format,
    });
    if (documentFilenameRef.current !== filename) return;
    console.log("Subtitle list updated with", segments.length, "subtitles");
    setSpeakers(transcript.speakers || []);
    setSubtitles(segments);
    setSubtitleLanguage(transcript.language);
    setDocumentFormatSettings(format);
    setReformatGeneration((n) => n + 1);
  };

  const captureDocumentSnapshot = async (
    filename: string | null = documentFilenameRef.current,
  ): Promise<SubtitleDocumentSnapshot | null> => {
    await flushPendingSubtitleSave();
    if (!filename) return null;
    const transcript = await readSubtitleDocument(filename);
    if (!transcript) return null;
    return {
      filename,
      segments: transcript.segments ?? [],
      editedSegments: transcript.editedSegments ?? null,
      formatSettings: readStoredFormatSettings(transcript.formatSettings),
    };
  };

  const restoreDocumentSnapshot = async (snapshot: SubtitleDocumentSnapshot) => {
    // Supersede any reformat still in flight, so it can't land on top.
    reformatRequestRef.current++;
    await updateSubtitleDocument(snapshot.filename, {
      subtitles: snapshot.segments,
      editedSegments: snapshot.editedSegments,
      ...(snapshot.formatSettings ? { formatSettings: snapshot.formatSettings } : {}),
    });
    if (documentFilenameRef.current !== snapshot.filename) return;
    setSubtitles(snapshot.segments);
    setDocumentFormatSettings(snapshot.formatSettings);
    setReformatGeneration((n) => n + 1);
  };

  async function exportSubtitlesAs(
    format: SubtitleExportFormat,
    subtitlesParam?: Subtitle[],
    speakersParam?: Speaker[]
  ) {
    const subtitlesToExport = subtitlesParam || subtitles;
    const speakersToExport = speakersParam || speakers;
    
    try {
      if (!canExportSubtitles(subtitlesToExport)) {
        throw new Error('No subtitles available to export');
      }

      const startedFilename = currentSubtitleDocumentFilename;
      const startedSubtitles = subtitlesToExport;
      const startedSpeakers = speakersToExport;

      let storageName: string | null = null;
      if (startedFilename) {
        try {
          storageName = await basename(startedFilename);
        } catch (error) {
          console.warn('Failed to extract filename from path, using default:', error);
        }
      }
      const baseName = subtitleExportBaseName(
        currentSubtitleDocumentSourceName,
        storageName,
      );

      const { defaultPath, filters } = subtitleExportDialogOptions(format, baseName);
      const filePath = subtitleExportWritePath(await save({
        defaultPath,
        filters,
      }));

      if (!filePath) {
        console.log('Save was canceled');
        return;
      }

      if (format === 'json') {
        const outcome = await writeJsonTranscriptExport({
          chosenPath: filePath,
          hasSavedDocument: Boolean(startedFilename),
          flush: flushPendingSubtitleSave,
          readDocument: () => readSubtitleDocument(startedFilename as string),
          write: writeTextFile,
          startedFilename,
          currentFilename: () => documentFilenameRef.current,
          startedSubtitles,
          startedSpeakers,
          liveSubtitles: () => subtitlesRef.current,
          liveSpeakers: () => speakersRef.current,
        });
        if (outcome === 'written') {
          console.log('JSON transcript file saved successfully to', filePath);
        }
        return;
      }

      let mediaEnd: number | undefined;
      if (startedFilename && format !== 'txt') {
        try {
          mediaEnd = (await readSubtitleDocument(startedFilename))?.mediaEnd;
        } catch (error) {
          console.warn('Failed to read the recording end for SRT export:', error);
        }
      }
      const sameDocument = documentFilenameRef.current === startedFilename;
      const exportSubtitles = sameDocument ? subtitlesRef.current : startedSubtitles;
      const exportSpeakers = sameDocument ? speakersRef.current : startedSpeakers;

      const content = buildSubtitleExportContent(format, exportSubtitles, exportSpeakers, mediaEnd);
      if (!content || content.trim() === '') {
        console.error(`Generated ${format} data is empty`);
        throw new Error(`Generated ${format} data is empty`);
      }

      await writeTextFile(filePath, content);
      console.log(`${format} file saved successfully to`, filePath);
    } catch (error) {
      console.error(`Failed to save ${format} file`, error);
      toast.error(i18n.t("importExport.exportFailed"));
    }
  }

  async function importSubtitles(settings: Settings, fileInput: string | null, timelineId: string) {
    try {
      const transcriptPath = await open({
        multiple: false,
        directory: false,
        filters: [{
          name: 'SRT Files',
          extensions: ['srt']
        }],
        defaultPath: await downloadDir()
      });

      if (!transcriptPath) {
        console.log('Open was canceled');
        return;
      }

      // read srt file and convert to json using robust parser
      const srtData = await readTextFile(transcriptPath);
      const subtitles = parseSrt(srtData);
      let transcript = { segments: subtitles };

      // Save transcript to file in Transcripts directory
      let filename = generateSubtitleDocumentFilename(
        settings.audioInputMode === "file",
        fileInput,
        timelineId,
        settings.audioInputMode === "file" ? undefined : timelineInfo?.name,
      );
      console.log("Saving transcript to:", filename);
      // No speakers for imported subtitles.
      // Content formatting is skipped here — imported SRTs lack word-level data.
      // Users can apply formatting via the reformat flow after import.
      let { segments } = await saveSubtitleDocument(transcript, filename, {
        metadata: {
          sourceType: getTranscriptSourceType(settings.audioInputMode, selectedIntegration),
          displayName: settings.audioInputMode === "file"
            ? (fileInput?.split(/[/\\]/).pop()?.replace(/\.[^/.\\]+$/, '') || 'transcript')
            : timelineInfo?.name || 'transcript',
          timelineId: settings.audioInputMode === "file" ? undefined : timelineId,
          timelineName: settings.audioInputMode === "file" ? undefined : timelineInfo?.name,
          sourceFilePath: settings.audioInputMode === "file" ? fileInput || undefined : undefined,
          sourceFileName: settings.audioInputMode === "file" && fileInput
            ? fileInput.split(/[/\\]/).pop() || undefined
            : undefined,
        }
      });
      setCurrentSubtitleDocumentFilename(filename)
      setCurrentSubtitleDocumentSourceName(
        settings.audioInputMode === "file"
          ? fileInput?.split(/[/\\]/).pop() || null
          : timelineInfo?.name || null,
      )
      setSubtitleLanguage(undefined)
      setSubtitles(segments)
      // SRTs carry no word timings to reformat from, and no format to record.
      setDocumentFormatSettings(null)
    } catch (error) {
      console.error('Failed to open file', error);
      // Error handling should be done by caller
      throw error;
    }
  }

  const openStoredSubtitleDocument = (filename: string, transcript: any) => {
    setSubtitles(transcript?.segments || []);
    setSpeakers(transcript?.speakers || []);
    setCurrentSubtitleDocumentFilename(filename);
    setCurrentSubtitleDocumentSourceName(subtitleDocumentSourceName(transcript));
    setSubtitleLanguage(transcript?.language);
    setDocumentFormatSettings(readStoredFormatSettings(transcript?.formatSettings));
    if (typeof transcript?.mark_in === "number") {
      setMarkIn(transcript.mark_in);
    }
    loadFontForLanguage(transcript?.language);
  };

  const closeDeletedSubtitleDocument = (filename: string) => {
    if (pendingSaveRef.current?.filename === filename) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
    }
    if (documentFilenameRef.current !== filename) return;
    setSubtitles([]);
    setSpeakers([]);
    setCurrentSubtitleDocumentFilename(null);
    setCurrentSubtitleDocumentSourceName(null);
    setSubtitleLanguage(undefined);
    setDocumentFormatSettings(null);
    setMarkIn(0);
  };

  return (
    <SubtitleDocumentContext.Provider value={{
      subtitles,
      speakers,
      markIn,
      currentSubtitleDocumentFilename,
      currentSubtitleDocumentSourceName,
      subtitleLanguage,
      setSubtitles,
      setSpeakers,
      setCurrentSubtitleDocumentFilename,
      updateSpeakers,
      updateSubtitles,
      flushPendingSubtitleSave,
      processTranscriptionResults,
      reformatSubtitles,
      saveTranscriptionResult,
      documentFormatSettings,
      reformatGeneration,
      editGeneration,
      captureDocumentSnapshot,
      restoreDocumentSnapshot,
      exportSubtitlesAs,
      importSubtitles,
      loadSubtitles,
      openStoredSubtitleDocument,
      closeDeletedSubtitleDocument,
    }}>
      {children}
    </SubtitleDocumentContext.Provider>
  );
}

// The document context, or null outside its provider (the kit page).
export const useOptionalSubtitleDocument = () => useContext(SubtitleDocumentContext);

export const useSubtitleDocument = () => {
  const context = useContext(SubtitleDocumentContext);
  if (!context) {
    throw new Error('useSubtitleDocument must be used within a SubtitleDocumentProvider');
  }
  return context;
};

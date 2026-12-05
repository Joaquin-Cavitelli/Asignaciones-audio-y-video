import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  applyProgramRulesToPages,
  type LocalPdfParseResult,
  type RawPdfTextItem,
} from './localPdfRules';
import type { TeamPerson } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type { LocalPdfParseResult };

export async function parsePdfFilesLocally(params: {
  files: File[];
  members: TeamPerson[];
  referenceYear: number;
  habitualDays: number[];
  extraAssignmentTypes?: string[];
}): Promise<LocalPdfParseResult> {
  const { files, members, referenceYear, habitualDays, extraAssignmentTypes } = params;
  const pagesByFile: Array<{ fileName: string; pagesItems: RawPdfTextItem[][] }> = [];

  for (const file of files) {
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdfDoc = await loadingTask.promise;
    const pagesItems: RawPdfTextItem[][] = [];

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawItems: RawPdfTextItem[] = [];

      for (const item of textContent.items) {
        if ('str' in item && item.str && item.str.trim()) {
          const transform = item.transform as number[];
          rawItems.push({
            x: transform[4],
            y: transform[5],
            str: item.str,
          });
        }
      }
      pagesItems.push(rawItems);
    }

    pagesByFile.push({ fileName: file.name, pagesItems });
  }

  return applyProgramRulesToPages({
    pages: pagesByFile,
    members,
    referenceYear,
    habitualDays,
    extraAssignmentTypes,
  });
}

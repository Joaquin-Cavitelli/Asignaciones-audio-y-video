import { formatDayMonthEs, formatWeekdayEs } from './dateUtils';
import type {
  AdditionalAssignment,
  TechnicalAssignment,
} from '../types';

export interface ExportableMeetingRow {
  date: string;
  title?: string;
  assignments: TechnicalAssignment[];
  additionalAssignments: AdditionalAssignment[];
}

export interface ExportableTaskCol {
  id: string;
  name: string;
}

export interface ExportablePersonRef {
  id: string;
  name: string;
  color: string;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function truncateToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export async function exportScheduleAsPng(params: {
  meetings: ExportableMeetingRow[];
  tasks: ExportableTaskCol[];
  people: ExportablePersonRef[];
  organizationName: string;
  subtitle?: string;
  fileName?: string;
}): Promise<void> {
  if (params.meetings.length === 0) {
    throw new Error('No hay reuniones para exportar.');
  }

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with fallback sans-serif font
    }
  }

  const fontFamily =
    '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  const peopleById = new Map(params.people.map((p) => [p.id, p]));
  const tasks = params.tasks;
  const meetings = [...params.meetings].sort((a, b) => a.date.localeCompare(b.date));

  const outerPad = 16;
  const dateColW = 165;
  const taskColW = tasks.length <= 3 ? 180 : 156;
  const addColW = 360;
  const tableW = dateColW + tasks.length * taskColW + addColW;
  const canvasW = outerPad * 2 + tableW;

  const theadH = 44;

  // Measurement pass using a temporary 1x1 canvas
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 10;
  measureCanvas.height = 10;
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Tu navegador no permite generar imágenes.');
  }

  const addPaddingX = 20;
  const addTextMaxW = addColW - addPaddingX * 2;

  interface RowLayout {
    meeting: ExportableMeetingRow;
    height: number;
    addItems: Array<{
      personName: string;
      lines: string[]; // lines after/including colon
    }>;
  }

  const rowLayouts: RowLayout[] = meetings.map((m) => {
    const addItems: RowLayout['addItems'] = [];
    let addTotalLinesHeight = 0;

    if (m.additionalAssignments.length > 0) {
      for (const add of m.additionalAssignments) {
        mCtx.font = `600 13px ${fontFamily}`;
        const namePart = `${add.personName} : `;
        const nameW = mCtx.measureText(namePart).width;
        mCtx.font = `400 13px ${fontFamily}`;

        // Wrap full assignment string carefully considering first line offset
        const firstLineAvail = Math.max(80, addTextMaxW - nameW);
        const words = add.assignmentType.trim().split(/\s+/).filter(Boolean);
        const wrappedLines: string[] = [];
        let firstLine = '';
        let idx = 0;

        while (idx < words.length) {
          const next = firstLine ? `${firstLine} ${words[idx]}` : words[idx];
          if (mCtx.measureText(next).width <= firstLineAvail) {
            firstLine = next;
            idx += 1;
          } else {
            break;
          }
        }
        if (!firstLine && words.length > 0) {
          firstLine = words[0];
          idx = 1;
        }
        wrappedLines.push(firstLine);

        if (idx < words.length) {
          const restText = words.slice(idx).join(' ');
          wrappedLines.push(...wrapTextLines(mCtx, restText, addTextMaxW));
        }

        addItems.push({
          personName: add.personName,
          lines: wrappedLines,
        });

        addTotalLinesHeight += wrappedLines.length * 18 + 8;
      }
      addTotalLinesHeight -= 8; // remove trailing item gap
    }

    const dateHeight = 48;
    const badgeHeight = 42;
    const minRowH = 74;
    const contentH = Math.max(dateHeight, badgeHeight, addTotalLinesHeight) + 28;
    return {
      meeting: m,
      height: Math.max(minRowH, contentH),
      addItems,
    };
  });

  const totalRowsH = rowLayouts.reduce((acc, r) => acc + r.height, 0);
  const tableH = theadH + totalRowsH;
  const canvasH = outerPad * 2 + tableH;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * dpr);
  canvas.height = Math.round(canvasH * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo de exportación.');
  }
  ctx.scale(dpr, dpr);

  // Page background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const firstDate = meetings[0]?.date || '';
  const lastDate = meetings[meetings.length - 1]?.date || '';

  // Table outer container with rounded corners & border
  const tableX = outerPad;
  const tableY = outerPad;

  ctx.save();
  drawRoundedRect(ctx, tableX, tableY, tableW, tableH, 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();

  // Header row background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(tableX, tableY, tableW, theadH);

  // Header bottom divider
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(tableX, tableY + theadH - 1, tableW, 1);

  // Column headers
  ctx.fillStyle = '#64748B';
  ctx.font = `600 11px ${fontFamily}`;
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.fillText('FECHA', tableX + 20, tableY + theadH / 2);

  tasks.forEach((task, idx) => {
    const colCenterX = tableX + dateColW + idx * taskColW + taskColW / 2;
    ctx.textAlign = 'center';
    ctx.fillText(task.name.toUpperCase(), colCenterX, tableY + theadH / 2);
  });

  ctx.textAlign = 'left';
  const addColX = tableX + dateColW + tasks.length * taskColW;
  ctx.fillText('ASIGNACIONES', addColX + addPaddingX, tableY + theadH / 2);

  // Rows
  let curY = tableY + theadH;
  rowLayouts.forEach((row, rowIdx) => {
    const m = row.meeting;
    const rowH = row.height;

    if (rowIdx > 0) {
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(tableX, curY, tableW, 1);
    }

    // Subtle vertical separator after FECHA
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(tableX + dateColW, curY, 1, rowH);

    // Dashed vertical separators between task columns
    ctx.save();
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (let tIdx = 0; tIdx < tasks.length; tIdx++) {
      const sepX = tableX + dateColW + (tIdx + 1) * taskColW;
      ctx.beginPath();
      ctx.moveTo(sepX, curY);
      ctx.lineTo(sepX, curY + rowH);
      ctx.stroke();
    }
    ctx.restore();

    // FECHA column
    const dateCenterY = curY + rowH / 2;
    const dateTopOffset = -9;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1E293B';
    ctx.font = `700 17px ${fontFamily}`;
    ctx.fillText(formatWeekdayEs(m.date), tableX + 20, dateCenterY + dateTopOffset);

    ctx.fillStyle = '#64748B';
    ctx.font = `500 12px ${fontFamily}`;
    ctx.fillText(formatDayMonthEs(m.date).toUpperCase(), tableX + 20, dateCenterY + dateTopOffset + 20);

    // Task badge cells
    const badgeW = taskColW - 28;
    const badgeH = 40;
    const badgeY = curY + (rowH - badgeH) / 2;

    tasks.forEach((task, tIdx) => {
      const assignment = m.assignments.find((a) => a.taskId === task.id);
      const person = assignment?.personId ? peopleById.get(assignment.personId) : null;
      const cellX = tableX + dateColW + tIdx * taskColW;
      const badgeX = cellX + (taskColW - badgeW) / 2;

      if (person) {
        drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 8);
        ctx.fillStyle = person.color || '#271D5C';
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `600 14px ${fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          truncateToWidth(ctx, person.name, badgeW - 18),
          badgeX + badgeW / 2,
          badgeY + badgeH / 2
        );
      }
    });

    // Additional Assignments Column (left blank when empty)
    if (row.addItems.length > 0) {
      const blockH =
        row.addItems.reduce((acc, item) => acc + item.lines.length * 18 + 8, 0) - 8;
      let itemY = curY + (rowH - blockH) / 2;

      for (const item of row.addItems) {
        const textStartX = addColX + addPaddingX;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        // Bold person name + colon
        const namePart = `${item.personName} : `;
        ctx.font = `600 13px ${fontFamily}`;
        ctx.fillStyle = '#1E293B';
        ctx.fillText(namePart, textStartX, itemY);
        const nameW = ctx.measureText(namePart).width;

        // First line remainder
        ctx.font = `400 13px ${fontFamily}`;
        ctx.fillStyle = '#64748B';
        if (item.lines[0]) {
          ctx.fillText(item.lines[0], textStartX + nameW, itemY);
        }

        // Subsequent wrapped lines
        for (let lIdx = 1; lIdx < item.lines.length; lIdx++) {
          ctx.fillText(item.lines[lIdx], textStartX, itemY + lIdx * 18);
        }

        itemY += item.lines.length * 18 + 8;
      }
    }

    curY += rowH;
  });

  ctx.restore();

  // Outer border on top of clipped table
  drawRoundedRect(ctx, tableX, tableY, tableW, tableH, 14);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
  );
  if (!blob) {
    throw new Error('No se pudo exportar la imagen PNG.');
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeName =
    params.fileName ||
    `asignaciones-${firstDate || 'reuniones'}${lastDate && lastDate !== firstDate ? `-al-${lastDate}` : ''}.png`;
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

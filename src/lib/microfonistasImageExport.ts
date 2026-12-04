import type { MicrofonistaPerson } from '../types';

export interface MicrofonistaExportGroup {
  group: string;
  items: MicrofonistaPerson[];
}

export function groupMicrofonistasForView(
  list: MicrofonistaPerson[]
): MicrofonistaExportGroup[] {
  const map = new Map<string, MicrofonistaPerson[]>();
  for (const item of list) {
    const groupName = (item.group || 'Prioridad').trim();
    const arr = map.get(groupName) || [];
    arr.push(item);
    map.set(groupName, arr);
  }

  const getRank = (g: string): number => {
    const lower = g.toLowerCase();
    if (lower === 'prioridad') return 0;
    if (lower === 'ministeriales') return 1;
    return 2;
  };

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      const rDiff = getRank(a) - getRank(b);
      return rDiff !== 0 ? rDiff : a.localeCompare(b);
    })
    .map(([group, items]) => ({
      group,
      items: [...items].sort((a, b) => {
        const oDiff = (a.order ?? 0) - (b.order ?? 0);
        return oDiff !== 0 ? oDiff : a.name.localeCompare(b.name);
      }),
    }));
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

export async function exportMicrofonistasAsPng(params: {
  microfonistas: MicrofonistaPerson[];
  fileName?: string;
}): Promise<void> {
  const groups = groupMicrofonistasForView(params.microfonistas);
  if (groups.length === 0) {
    throw new Error('No hay microfonistas disponibles para exportar.');
  }

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Fallback font
    }
  }

  const fontFamily =
    '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 10;
  measureCanvas.height = 10;
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Tu navegador no permite generar imágenes.');
  }

  const cardInnerPadX = 20;
  let maxRowContentW = 280;

  for (const g of groups) {
    mCtx.font = `700 13px ${fontFamily}`;
    const headerCountLabel = `${g.items.length} ${g.items.length === 1 ? 'disponible' : 'disponibles'}`;
    const headerW = mCtx.measureText(g.group).width + mCtx.measureText(headerCountLabel).width + 64;
    if (headerW > maxRowContentW) maxRowContentW = headerW;

    for (const item of g.items) {
      mCtx.font = `600 14px ${fontFamily}`;
      let w = mCtx.measureText(item.name).width;
      if (item.notes && item.notes.trim()) {
        mCtx.font = `400 12.5px ${fontFamily}`;
        w += mCtx.measureText(`  ·  ${item.notes.trim()}`).width;
      }
      if (w > maxRowContentW) maxRowContentW = w;
    }
  }

  const outerPad = 24;
  const cardW = Math.min(540, Math.max(400, Math.ceil(maxRowContentW + cardInnerPadX * 2)));
  const canvasW = outerPad * 2 + cardW;

  const topHeaderH = 38;
  const headerBottomGap = 14;
  const cardHeaderH = 42;
  const rowH = 40;
  const cardGap = 16;

  const groupLayouts = groups.map((g) => {
    const bodyH = g.items.length * rowH;
    const cardH = cardHeaderH + bodyH;
    return {
      group: g.group,
      items: g.items,
      cardH,
    };
  });

  const totalCardsH =
    groupLayouts.reduce((acc, g) => acc + g.cardH, 0) +
    Math.max(0, groupLayouts.length - 1) * cardGap;

  const canvasH = outerPad * 2 + topHeaderH + headerBottomGap + totalCardsH;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * dpr);
  canvas.height = Math.round(canvasH * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo de exportación.');
  }
  ctx.scale(dpr, dpr);

  // Page canvas background matching app slate-50
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const totalCount = groups.reduce((acc, g) => acc + g.items.length, 0);

  // Top editorial title row
  const headerX = outerPad;
  const headerY = outerPad;
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 20px ${fontFamily}`;
  ctx.fillText('Microfonistas', headerX + 2, headerY + topHeaderH / 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 12px ${fontFamily}`;
  ctx.fillText(
    `${totalCount} ${totalCount === 1 ? 'integrante' : 'integrantes'}`,
    headerX + cardW - 2,
    headerY + topHeaderH / 2 + 1
  );

  // Group Cards
  let curY = headerY + topHeaderH + headerBottomGap;

  for (const gl of groupLayouts) {
    const cx = outerPad;
    const cy = curY;

    // Subtle soft shadow behind card
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.04)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;
    drawRoundedRect(ctx, cx, cy, cardW, gl.cardH, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    // Clipped card contents
    ctx.save();
    drawRoundedRect(ctx, cx, cy, cardW, gl.cardH, 14);
    ctx.clip();

    // Card header strip
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(cx, cy, cardW, cardHeaderH);

    // Header bottom divider
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(cx, cy + cardHeaderH - 1, cardW, 1);

    // Group Title & Count
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 13px ${fontFamily}`;
    ctx.fillText(gl.group, cx + cardInnerPadX, cy + cardHeaderH / 2 + 0.5);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748B';
    ctx.font = `500 11.5px ${fontFamily}`;
    ctx.fillText(
      `${gl.items.length} ${gl.items.length === 1 ? 'disponible' : 'disponibles'}`,
      cx + cardW - cardInnerPadX,
      cy + cardHeaderH / 2 + 0.5
    );

    // Rows
    const maxRowTextW = cardW - cardInnerPadX * 2;

    gl.items.forEach((item, idx) => {
      const rowY = cy + cardHeaderH + idx * rowH;

      if (idx > 0) {
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(cx + cardInnerPadX, rowY, cardW - cardInnerPadX * 2, 1);
      }

      const centerY = rowY + rowH / 2 + 0.5;
      const textX = cx + cardInnerPadX;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      const noteText = item.notes?.trim() ? `· ${item.notes.trim()}` : '';

      if (noteText) {
        ctx.font = `600 14px ${fontFamily}`;
        const rawNameW = ctx.measureText(item.name).width;
        const maxNameW = Math.min(rawNameW, maxRowTextW * 0.68);
        const safeName = truncateToWidth(ctx, item.name, maxNameW);
        const actualNameW = ctx.measureText(safeName).width;

        ctx.fillStyle = '#0F172A';
        ctx.fillText(safeName, textX, centerY);

        const gap = 8;
        const availNoteW = Math.max(0, maxRowTextW - actualNameW - gap);
        if (availNoteW > 24) {
          ctx.font = `400 12px ${fontFamily}`;
          ctx.fillStyle = '#64748B';
          ctx.fillText(truncateToWidth(ctx, noteText, availNoteW), textX + actualNameW + gap, centerY);
        }
      } else {
        ctx.font = `600 14px ${fontFamily}`;
        ctx.fillStyle = '#0F172A';
        ctx.fillText(truncateToWidth(ctx, item.name, maxRowTextW), textX, centerY);
      }
    });

    ctx.restore();

    // Crisp card border matching Tailwind border-slate-200
    drawRoundedRect(ctx, cx, cy, cardW, gl.cardH, 14);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    curY += gl.cardH + cardGap;
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
  );
  if (!blob) {
    throw new Error('No se pudo exportar la imagen PNG.');
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = params.fileName || 'microfonistas.png';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

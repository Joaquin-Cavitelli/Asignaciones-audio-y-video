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

  let maxNameW = 240;
  mCtx.font = `500 14px ${fontFamily}`;
  for (const g of groups) {
    for (const item of g.items) {
      const label = item.notes?.trim() ? `${item.name} · ${item.notes.trim()}` : item.name;
      const w = mCtx.measureText(label).width + 36;
      if (w > maxNameW) maxNameW = w;
    }
  }

  const outerPad = 20;
  const sideLabelW = 54;
  const nameColW = Math.min(460, Math.max(300, Math.ceil(maxNameW)));
  const blockW = sideLabelW + nameColW;
  const canvasW = outerPad * 2 + blockW;

  const titleBoxH = 46;
  const sectionGap = 16;
  const rowH = 38;

  const groupBlocks = groups.map((g) => {
    mCtx.font = `700 13px ${fontFamily}`;
    const minRotatedHeight = Math.ceil(mCtx.measureText(g.group).width) + 32;
    const rowsHeight = g.items.length * rowH;
    const blockH = Math.max(rowsHeight, minRotatedHeight);
    const effectiveRowH = blockH / g.items.length;
    return {
      group: g.group,
      items: g.items,
      blockH,
      effectiveRowH,
    };
  });

  const totalGroupsH =
    groupBlocks.reduce((acc, g) => acc + g.blockH, 0) +
    Math.max(0, groupBlocks.length - 1) * sectionGap;

  const canvasH = outerPad * 2 + titleBoxH + sectionGap + totalGroupsH;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * dpr);
  canvas.height = Math.round(canvasH * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo de exportación.');
  }
  ctx.scale(dpr, dpr);

  // Pure white background (no colored fills)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Top Header Box: "Microfonistas"
  const titleX = outerPad;
  const titleY = outerPad;
  drawRoundedRect(ctx, titleX, titleY, blockW, titleBoxH, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 16px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Microfonistas', titleX + blockW / 2, titleY + titleBoxH / 2 + 0.5);

  // Group Blocks (pure white, clean lines)
  let curY = titleY + titleBoxH + sectionGap;

  for (const gb of groupBlocks) {
    const bx = outerPad;
    const by = curY;

    ctx.save();
    drawRoundedRect(ctx, bx, by, blockW, gb.blockH, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();

    // Vertical divider separating left rotated group label
    ctx.fillStyle = '#334155';
    ctx.fillRect(bx + sideLabelW, by, 1.25, gb.blockH);

    // Subtle horizontal row dividers on the right column
    ctx.fillStyle = '#CBD5E1';
    for (let i = 1; i < gb.items.length; i++) {
      const lineY = Math.round(by + i * gb.effectiveRowH);
      ctx.fillRect(bx + sideLabelW, lineY, nameColW, 1);
    }

    // Rotated vertical group title (dark text on white background)
    ctx.save();
    ctx.translate(bx + sideLabelW / 2, by + gb.blockH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 13px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(gb.group, 0, 0);
    ctx.restore();

    // Rows (names only, no numbers)
    ctx.textBaseline = 'middle';
    gb.items.forEach((item, idx) => {
      const rowCenterY = by + idx * gb.effectiveRowH + gb.effectiveRowH / 2 + 0.5;
      const textX = bx + sideLabelW + 16;

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = `500 14px ${fontFamily}`;
      ctx.fillText(item.name, textX, rowCenterY);

      if (item.notes && item.notes.trim()) {
        const nameW = ctx.measureText(`${item.name}  `).width;
        ctx.fillStyle = '#64748B';
        ctx.font = `400 12px ${fontFamily}`;
        ctx.fillText(`· ${item.notes.trim()}`, textX + nameW, rowCenterY);
      }
    });

    ctx.restore();

    // Outer card border
    drawRoundedRect(ctx, bx, by, blockW, gb.blockH, 12);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    curY += gb.blockH + sectionGap;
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

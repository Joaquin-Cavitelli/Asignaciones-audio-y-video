import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

dotenv.config();

const PORT = 3000;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'joakindel95@gmail.com').toLowerCase();

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

async function verifyAdminRequest(authHeader: string | undefined): Promise<{ uid: string; email: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw { status: 401, message: 'Se requiere iniciar sesión como administrador.' };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    throw { status: 401, message: 'Token de sesión inválido.' };
  }

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!lookupRes.ok) {
    throw { status: 401, message: 'No se pudo verificar la sesión de Firebase.' };
  }

  const lookupData = (await lookupRes.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };

  const user = lookupData.users?.[0];
  if (!user || !user.localId || !user.email || user.emailVerified !== true) {
    throw { status: 401, message: 'Cuenta no verificada o sesión expirada.' };
  }

  const email = user.email.toLowerCase();
  if (email === ADMIN_EMAIL) {
    return { uid: user.localId, email };
  }

  const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/admins/${encodeURIComponent(
    user.localId
  )}`;

  const adminCheckRes = await fetch(adminDocUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (adminCheckRes.ok) {
    return { uid: user.localId, email };
  }

  throw { status: 403, message: 'Acceso denegado: se requieren permisos de administrador.' };
}

interface MemberInput {
  id: string;
  name: string;
  aliases: string[];
}

interface PdfFileInput {
  name: string;
  mimeType: string;
  base64: string;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/parse-pdf', async (req, res) => {
    try {
      await verifyAdminRequest(req.headers.authorization);

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'No se encontró la clave GEMINI_API_KEY en el servidor.',
        });
      }

      const body = req.body as {
        files?: PdfFileInput[];
        members?: MemberInput[];
        referenceYear?: number;
        habitualDays?: number[];
      };

      const files = Array.isArray(body?.files) ? body.files : [];
      const members = Array.isArray(body?.members) ? body.members : [];
      const referenceYear =
        typeof body?.referenceYear === 'number' && body.referenceYear >= 2020 && body.referenceYear <= 2100
          ? body.referenceYear
          : new Date().getFullYear();
      const rawHabitualDays = Array.isArray(body?.habitualDays)
        ? body.habitualDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [];
      const habitualDays = rawHabitualDays.length > 0 ? rawHabitualDays : [4, 6];

      if (files.length === 0 || files.length > 5) {
        return res.status(400).json({
          error: 'Debes cargar entre 1 y 5 archivos PDF por lote.',
        });
      }

      const pdfParts = [];
      for (const f of files) {
        if (
          !f ||
          typeof f.base64 !== 'string' ||
          typeof f.name !== 'string' ||
          f.mimeType !== 'application/pdf'
        ) {
          return res.status(400).json({ error: 'Formato de archivo inválido. Solo se aceptan PDF.' });
        }
        const cleanBase64 = f.base64.replace(/^data:application\/pdf;base64,/, '').trim();
        if (!cleanBase64 || cleanBase64.length > 35 * 1024 * 1024) {
          return res.status(400).json({
            error: `El archivo "${f.name}" está vacío o supera el límite permitido.`,
          });
        }
        pdfParts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: cleanBase64,
          },
        });
      }

      const memberContext = members
        .slice(0, 150)
        .map((m) => ({
          id: String(m.id || '').slice(0, 64),
          name: String(m.name || '').slice(0, 60),
          aliases: Array.isArray(m.aliases) ? m.aliases.slice(0, 10).map((a) => String(a).slice(0, 60)) : [],
        }));

      const systemInstruction = `Eres un asistente especializado en analizar programas de reuniones semanales en PDF (como programas de "Vida y Ministerio Cristianos", reuniones de fin de semana, Atalaya, discursos públicos y asignaciones individuales).

Tu objetivo es extraer con máxima precisión:
1. Cada fecha o semana de reunión presente en los PDFs y si corresponde a reunión entre semana ("midweek") o de fin de semana ("weekend").
2. Las asignaciones o responsabilidades individuales de cada reunión (Presidencia, Oración, Tesoros de la Biblia, Busquemos perlas escondidas, Lectura de la Biblia, Seamos mejores maestros, Nuestra vida cristiana, Lectura de libro, Discurso público, Conductor/Lector de La Atalaya, etc.) ÚNICAMENTE para las personas que forman parte del equipo registrado.

REGLAS ESTRICTAS:
- FILTRO DE EQUIPO (OBLIGATORIO): Incluye SOLAMENTE las asignaciones de personas que pertenezcan a la lista de integrantes del equipo proporcionada (por nombre o aliases, ignorando tildes o mayúsculas y considerando nombre + apellido o iniciales). IGNORA y NO incluyas en el JSON a ninguna persona ajena al equipo.
- CLASIFICACIÓN DE REUNIÓN ("meetingKind"):
  * Usa "midweek" cuando corresponda a la reunión de entre semana (por ejemplo: Vida y Ministerio Cristianos, Tesoros, Busquemos perlas escondidas, Seamos mejores maestros, Nuestra vida cristiana, Lectura de libro, o semana lunes-viernes).
  * Usa "weekend" cuando corresponda a la reunión de fin de semana (por ejemplo: Discurso público, La Atalaya, Lectura de atalaya, o fecha de sábado/domingo).
- Si el año no aparece explícitamente junto a una fecha (ej. "7 de noviembre" o "12 NOV"), infiérelo del encabezado del documento o usa ${referenceYear}.
- Convierte cada fecha al formato ISO exacto "YYYY-MM-DD" dentro de la semana correcta del programa.
- Si la coincidencia con un integrante del equipo es clara e inequívoca, establece "matchedPersonId" con su id y "confidence": "high".
- Si un nombre pertenece al equipo pero es ambiguo entre dos integrantes (ej. dice solo "Tomás" y en el equipo existen "Thomas C" y "Tomas M") o tiene una variante dudosa de un miembro del equipo, inclúyelo con "matchedPersonId": null y "confidence": "medium" (o "low") para revisión manual.
- No incluyas fechas que queden sin ninguna asignación del equipo.
- No inventes fechas ni nombres que no aparezcan en el PDF.`;

      const promptText = `Analiza los ${files.length} archivo(s) PDF adjunto(s) y extrae únicamente las asignaciones individuales correspondientes a integrantes de este equipo:

${JSON.stringify(memberContext, null, 2)}

Ignora por completo a las personas que no estén en esta lista del equipo. Devuelve el resultado estrictamente en formato JSON siguiendo el esquema configurado.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [...pdfParts, { text: promptText }],
        },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              meetings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: {
                      type: Type.STRING,
                      description: 'Fecha en formato YYYY-MM-DD dentro de la semana de la reunión',
                    },
                    meetingKind: {
                      type: Type.STRING,
                      description: '"midweek" (reunión entre semana) o "weekend" (reunión de fin de semana)',
                    },
                    rawDateLabel: {
                      type: Type.STRING,
                      description: 'Texto original de la fecha en el PDF',
                    },
                    meetingTitle: {
                      type: Type.STRING,
                      description: 'Título o tipo de reunión si aparece en el PDF',
                    },
                    additionalAssignments: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          rawPersonName: {
                            type: Type.STRING,
                            description: 'Nombre exacto leído del PDF',
                          },
                          matchedPersonId: {
                            type: Type.STRING,
                            nullable: true,
                            description: 'ID del integrante si la coincidencia es segura, o null si requiere revisión',
                          },
                          confidence: {
                            type: Type.STRING,
                            description: 'high, medium o low',
                          },
                          assignmentType: {
                            type: Type.STRING,
                            description: 'Tipo de asignación o responsabilidad (ej: Lectura de atalaya, Presidencia, Tesoros)',
                          },
                          section: {
                            type: Type.STRING,
                            description: 'Sección del programa si aplica',
                          },
                        },
                        required: ['rawPersonName', 'confidence', 'assignmentType'],
                      },
                    },
                  },
                  required: ['date', 'meetingKind', 'rawDateLabel', 'additionalAssignments'],
                },
              },
              warnings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Advertencias sobre fechas ilegibles o secciones incompletas',
              },
            },
            required: ['meetings', 'warnings'],
          },
        },
      });

      const rawText = (response.text ?? '{"meetings":[],"warnings":[]}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      const parsed = JSON.parse(rawText) as {
        meetings?: Array<{
          date?: string;
          meetingKind?: string;
          rawDateLabel?: string;
          meetingTitle?: string;
          additionalAssignments?: Array<{
            rawPersonName?: string;
            matchedPersonId?: string | null;
            confidence?: string;
            assignmentType?: string;
            section?: string;
          }>;
        }>;
        warnings?: string[];
      };

      const snapServerMeetingDate = (
        isoDate: string,
        kind: 'midweek' | 'weekend',
        days: number[]
      ): string => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
        const [y, m, d] = isoDate.split('-').map(Number);
        const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
        const monIndex = (dt.getUTCDay() + 6) % 7;
        const mondayMs = dt.getTime() - monIndex * 86400000;
        const midweekDay = days.find((day) => day >= 1 && day <= 5) ?? 4;
        const weekendDay = days.find((day) => day === 6 || day === 0) ?? 6;
        const targetWeekday = kind === 'midweek' ? midweekDay : weekendDay;
        const targetOffsetFromMonday = (targetWeekday + 6) % 7;
        const snapped = new Date(mondayMs + targetOffsetFromMonday * 86400000);
        const sy = snapped.getUTCFullYear();
        const sm = String(snapped.getUTCMonth() + 1).padStart(2, '0');
        const sd = String(snapped.getUTCDate()).padStart(2, '0');
        return `${sy}-${sm}-${sd}`;
      };

      const inferMeetingKind = (
        rawKind: string | undefined,
        isoDate: string,
        title: string | undefined,
        assignments: Array<{ assignmentType?: string; section?: string }>
      ): 'midweek' | 'weekend' => {
        const textHint = `${title || ''} ${assignments
          .map((a) => `${a.assignmentType || ''} ${a.section || ''}`)
          .join(' ')}`.toLowerCase();
        if (
          textHint.includes('atalaya') ||
          textHint.includes('discurso público') ||
          textHint.includes('discurso publico') ||
          textHint.includes('fin de semana')
        ) {
          return 'weekend';
        }
        if (
          textHint.includes('tesoros') ||
          textHint.includes('perlas') ||
          textHint.includes('maestros') ||
          textHint.includes('vida cristiana') ||
          textHint.includes('lectura de libro') ||
          textHint.includes('lectura de la biblia')
        ) {
          return 'midweek';
        }
        if (rawKind === 'weekend' || rawKind === 'midweek') return rawKind;
        if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
          const [y, m, d] = isoDate.split('-').map(Number);
          const day = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
          if (day === 0 || day === 6) return 'weekend';
        }
        return 'midweek';
      };

      const normalize = (s: string) =>
        s
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/th/g, 't')
          .replace(/[^a-z0-9\s]/g, ' ')
          .trim();

      const memberIdSet = new Set(memberContext.map((m) => m.id));
      const memberTokenSets = memberContext.map((m) => {
        const allNames = [m.name, ...m.aliases];
        const tokens = new Set<string>();
        for (const n of allNames) {
          for (const tok of normalize(n).split(/\s+/)) {
            if (tok.length >= 3) tokens.add(tok);
          }
        }
        return { id: m.id, tokens };
      });

      const isPlausibleTeamMember = (rawName: string, matchedId?: string | null): boolean => {
        if (matchedId && memberIdSet.has(matchedId)) return true;
        const rawTokens = normalize(rawName)
          .split(/\s+/)
          .filter((t) => t.length >= 3);
        if (rawTokens.length === 0) return false;
        return memberTokenSets.some((mt) => rawTokens.some((rt) => mt.tokens.has(rt)));
      };

      let filteredOutCount = 0;
      const filteredMeetings = (Array.isArray(parsed.meetings) ? parsed.meetings : [])
        .map((m) => {
          const assignments = Array.isArray(m.additionalAssignments) ? m.additionalAssignments : [];
          const kept = assignments.filter((a) => {
            const ok = isPlausibleTeamMember(a.rawPersonName || '', a.matchedPersonId);
            if (!ok) filteredOutCount += 1;
            return ok;
          });
          const meetingKind = inferMeetingKind(
            m.meetingKind,
            m.date || '',
            m.meetingTitle,
            kept
          );
          const snappedDate = snapServerMeetingDate(m.date || '', meetingKind, habitualDays);
          return {
            ...m,
            date: snappedDate,
            meetingKind,
            additionalAssignments: kept,
          };
        })
        .filter((m) => m.additionalAssignments.length > 0);

      return res.json({
        meetings: filteredMeetings,
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
        filteredOutCount,
      });
    } catch (err: unknown) {
      const customErr = err as { status?: number; message?: string };
      if (customErr && typeof customErr.status === 'number') {
        return res.status(customErr.status).json({ error: customErr.message || 'Error de autorización.' });
      }
      console.error('Error en /api/parse-pdf:', err);
      const message = err instanceof Error ? err.message : 'Error al procesar el PDF con IA.';
      return res.status(500).json({ error: message });
    }
  });

  // Ensure any unmatched /api/* route always returns JSON, never SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Ruta de API no encontrada.' });
  });

  // Ensure any Express/body-parser error on /api/* returns JSON, never HTML
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const e = err as { status?: number; statusCode?: number; type?: string; message?: string };
      const status = e?.status || e?.statusCode || 500;
      const message =
        e?.type === 'entity.too.large'
          ? 'El tamaño total del lote PDF supera el límite permitido (máx. 50 MB).'
          : e?.message || 'Error procesando la solicitud en el servidor.';
      res.status(status).json({ error: message });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

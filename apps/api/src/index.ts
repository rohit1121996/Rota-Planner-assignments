import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { initDb, seed, getUserByEmail } from './db';
import {
  appRouter,
  newSession,
  revokeSession,
  tokenFromRequest,
  userFromToken,
} from './router';

await initDb();
await seed();
const app = new Hono();
const webOrigin = process.env.WEB_ORIGIN || 'http://localhost:3000';
const mobilePreviewOrigin = process.env.MOBILE_PREVIEW_ORIGIN;
app.use(
  '*',
  cors({
    origin: (origin) =>
      origin === webOrigin || origin === mobilePreviewOrigin ? origin : '',
    credentials: true,
    allowHeaders: ['content-type', 'authorization'],
    allowMethods: ['GET', 'POST', 'OPTIONS'],
  }),
);
app.get('/health', (c) => c.json({ ok: true }));
app.post('/auth/login', async (c) => {
  if (c.req.header('origin') !== webOrigin)
    return c.json({ error: 'Invalid origin' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  const user = body.email ? await getUserByEmail(body.email) : null;
  if (
    !user ||
    !user.active ||
    !body.password ||
    !(await Bun.password.verify(body.password, user.passwordHash))
  )
    return c.json({ error: 'Invalid email or password' }, 401);
  if (user.role !== 'lead')
    return c.json({ error: 'Use the mobile app for engineer access' }, 403);
  const token = await newSession(user.id);
  c.header(
    'Set-Cookie',
    `rota_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`,
  );
  return c.json({ ok: true });
});
app.post('/auth/logout', async (c) => {
  if (c.req.header('cookie') && c.req.header('origin') !== webOrigin)
    return c.json({ error: 'Invalid origin' }, 403);
  const token = tokenFromRequest(c.req.raw);
  if (token) await revokeSession(token);
  c.header(
    'Set-Cookie',
    'rota_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
  );
  return c.json({ ok: true });
});
app.use('/trpc/*', async (c, next) => {
  if (
    c.req.method === 'POST' &&
    c.req.header('cookie') &&
    c.req.header('origin') !== webOrigin
  )
    return c.json({ error: 'Invalid origin' }, 403);
  await next();
});
app.all('/trpc/*', (c) =>
  fetchRequestHandler({
    endpoint: '/trpc',
    req: c.req.raw,
    router: appRouter,
    createContext: async () => ({
      user: await userFromToken(tokenFromRequest(c.req.raw)),
    }),
  }),
);
export default { port: Number(process.env.PORT || 3001), fetch: app.fetch };

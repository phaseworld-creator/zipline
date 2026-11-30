import { config } from '@/lib/config';
import { db } from '@/lib/db';
import { filePasswordExtra } from '@/lib/db/models/file';
import { userViewSchema } from '@/lib/db/models/user';
import { escapeLike } from '@/lib/db/utils';
import { sanitizeFilename } from '@/lib/fs';
import { formatRootUrl } from '@/lib/url';
import { FastifyReply, FastifyRequest } from 'fastify';
import { rawFileHandler } from './raw/[id]';
import { isDiscordCrawler, createFilePreviewHtml, createNoPreviewHtml } from '@/lib/discord';

type Params = {
  id: string;
};

type Query = {
  token?: string;
  download?: string;
};

export async function filesRoute(
  req: FastifyRequest<{ Params: Params; Querystring: Query }>,
  res: FastifyReply,
) {
  const { id } = req.params;
  const name = sanitizeFilename(id);
  if (!name) return res.callNotFound();

  const query = {
    columns: { name: true, type: true, size: true, discordPreviewMode: true },
    extras: filePasswordExtra,
    with: { user: { columns: { view: true } } },
  } as const;
  let file = await db.query.files.findFirst({ ...query, where: { name } });
  if (!file && config.files.extensionlessUrls && !name.includes('.')) {
    file = await db.query.files.findFirst({
      ...query,
      where: { name: { like: `${escapeLike(name)}.%` } },
      orderBy: { createdAt: 'desc' },
    });
  }
  if (!file) return res.callNotFound();
  const view = file.user ? userViewSchema.parse(file.user.view) : null;

  const viewUrl = formatRootUrl('/view', file.name);

  if (file.password) return res.redirect(viewUrl);

  if (isDiscordCrawler(req.headers['user-agent'])) {
    if (file.discordPreviewMode === 'none') {
      return res.header('Cache-Control', 'no-store').type('text/html').send(createNoPreviewHtml());
    }

    if (file.type.startsWith('video/')) {
      const host = req.headers.host ?? req.hostname;
      const fileUrl = new URL(req.raw.url ?? req.url, `${req.protocol}://${host}`).toString();
      return res
        .header('Cache-Control', 'no-store')
        .type('text/html')
        .send(createFilePreviewHtml(fileUrl, file.name, file.type, file.size));
    }
  }

  if (file.type.startsWith('text/')) {
    if (view?.disableTextFiles) return rawFileHandler(req, res);

    return res.redirect(viewUrl);
  }

  if (view?.enabled) return res.redirect(viewUrl);

  return rawFileHandler(req, res);
}

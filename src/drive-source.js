import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { JWT } from 'google-auth-library';

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

// A media source has list() -> [{ id, version, name, kind, folders, taken }] and download(id, file).
// kind is 'photo' or 'video'; folders is the path below the root, outermost first.
export function driveSource({ folderId, credentials, request = authorizedRequest(credentials) }) {
  async function children(parentId) {
    const files = [];
    let pageToken;
    do {
      const { data } = await request({
        url: API,
        params: {
          q: `'${parentId}' in parents and trashed = false`,
          fields: 'nextPageToken, files(id, name, mimeType, md5Checksum, imageMediaMetadata(time))',
          pageSize: 1000,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
          ...(pageToken && { pageToken }),
        },
      });
      files.push(...data.files);
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  let folderName = null;

  return {
    // The name is known after the first list().
    folder: () => ({ name: folderName, url: `https://drive.google.com/drive/folders/${folderId}` }),

    async list() {
      // Fails when access is lost, so sync never mistakes that for an emptied folder.
      const { data: root } = await request({ url: `${API}/${folderId}`, params: { fields: 'name', supportsAllDrives: true } });
      folderName = root.name;

      const items = [];
      const pending = [{ id: folderId, folders: [] }];
      const seen = new Set([folderId]);
      while (pending.length > 0) {
        const { id, folders } = pending.pop();
        for (const file of await children(id)) {
          const kind = { image: 'photo', video: 'video' }[file.mimeType.split('/')[0]];
          if (file.mimeType === FOLDER && !seen.has(file.id)) {
            seen.add(file.id);
            pending.push({ id: file.id, folders: [...folders, file.name] });
          } else if (kind) {
            items.push({
              id: file.id,
              version: file.md5Checksum ?? '',
              name: file.name,
              kind,
              folders,
              taken: file.imageMediaMetadata?.time ?? null,
            });
          }
        }
      }
      return items;
    },

    async download(id, file) {
      const { data } = await request({
        url: `${API}/${id}`,
        params: { alt: 'media', supportsAllDrives: true },
        responseType: 'stream',
        timeout: 30 * 60_000,
      });
      await pipeline(data, createWriteStream(file));
    },
  };
}

function authorizedRequest({ client_email: email, private_key: key }) {
  const client = new JWT({ email, key, scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
  return (options) => client.request({ timeout: 60_000, ...options });
}

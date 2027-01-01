import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driveSource } from '../src/drive-source.js';

test('follows pages and nested subfolders, ignoring files that are not media', async () => {
  const responses = {
    root: { files: [{ id: 'p1', name: '1.jpg', mimeType: 'image/jpeg', md5Checksum: 'x' }], nextPageToken: 'more' },
    'root/more': { files: [
      { id: 'sub', name: 'Holiday', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'v1', name: 'v.mp4', mimeType: 'video/mp4' },
      { id: 'd1', name: 'notes', mimeType: 'application/pdf' },
    ] },
    sub: { files: [{ id: 'p2', name: '2.heic', mimeType: 'image/heif', md5Checksum: 'y',
      imageMediaMetadata: { time: '2026:07:01 10:00:00' } },
      { id: 'deep', name: 'Beach', mimeType: 'application/vnd.google-apps.folder' }] },
    deep: { files: [{ id: 'p3', name: '3.jpg', mimeType: 'image/jpeg' }] },
  };
  const request = async ({ params }) => {
    if (!params.q) return { data: { name: 'Family photos' } };
    const parent = /^'(.+)' in parents/.exec(params.q)[1];
    return { data: responses[params.pageToken ? `${parent}/${params.pageToken}` : parent] };
  };
  const source = driveSource({ folderId: 'root', request });
  const items = await source.list();
  assert.equal(source.folder().name, 'Family photos');
  assert.deepEqual(items.map(({ id, kind, folders, taken }) => [id, kind, folders, taken]), [
    ['p1', 'photo', [], null],
    ['v1', 'video', [], null],
    ['p2', 'photo', ['Holiday'], '2026:07:01 10:00:00'],
    ['p3', 'photo', ['Holiday', 'Beach'], null],
  ]);
});

test('fails instead of reporting an empty folder when access is lost', async () => {
  const request = async () => { throw new Error('File not found'); };
  await assert.rejects(driveSource({ folderId: 'root', request }).list(), /not found/);
});

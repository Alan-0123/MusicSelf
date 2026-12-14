/**
 * localMusic — 一次性迁移：重解析本地曲库元数据
 *
 * 背景：旧版元数据编码修复先全局猜一个编码、再把标题/歌手/专辑一起按该编码重解，
 * 把本来就解对的字段也解坏了（标题被截断成 `\x17E` 这类字符），内嵌歌词的 latin1 错解也没修。
 * 解析器修好后，已经入库的标题/歌手/专辑仍是旧结果；增量扫描只看 mtime/size，不会重读这些文件。
 *
 * 这里在启动后于后台把本地歌曲的标签重读一遍，同时刷新 local_music 与 music_items
 * （歌单里保存的是歌曲副本，不跟着改的话歌单里仍是旧标题）。完成后写完成标记，只跑一次。
 */

import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { parseAudioMeta } from '@infra/localMusic/common/parseAudioMeta';

// v3：在 v2 的编码修复之外，增加了「丢弃 kuwo/随机串等占位标签、回退文件名」
const MARKER_NAME = '.legacy-meta-reparse-v3';
const CONCURRENCY = 8;

export async function runLegacyMetaReparse(
    db: Database.Database,
    userDataDir: string,
    onChanged?: () => void,
): Promise<void> {
    const markerPath = path.join(userDataDir, MARKER_NAME);
    try {
        if (fs.existsSync(markerPath)) return;
    } catch {
        return; // 拿不到 userData 就不迁移，下次启动再试
    }

    try {
        const rows = db
            .prepare('SELECT file_path AS filePath, platform, music_id AS musicId FROM local_music')
            .all() as Array<{ filePath: string; platform: string; musicId: string }>;

        const updateLocal = db.prepare(
            'UPDATE local_music SET title = @title, artist = @artist, album = @album WHERE file_path = @filePath',
        );
        const updateItem = db.prepare(
            'UPDATE music_items SET title = @title, artist = @artist, album = @album WHERE platform = @platform AND id = @id',
        );

        let changed = 0;
        let cursor = 0;

        const worker = async () => {
            while (cursor < rows.length) {
                const row = rows[cursor++];
                try {
                    const meta = await parseAudioMeta(row.filePath, {
                        skipCovers: true,
                        skipLyrics: true,
                    });
                    const title = meta.title ?? path.parse(row.filePath).name;
                    const artist = meta.artist ?? '';
                    const album = meta.album ?? '';

                    db.transaction(() => {
                        updateLocal.run({ title, artist, album, filePath: row.filePath });
                        updateItem.run({
                            title,
                            artist,
                            album,
                            platform: row.platform,
                            id: row.musicId,
                        });
                    })();
                    changed += 1;
                } catch {
                    // 文件已删除或读不了：跳过这一条
                }
            }
        };

        await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

        fs.writeFileSync(markerPath, String(Date.now()));
        if (changed > 0) onChanged?.();
    } catch {
        // 迁移失败不阻塞启动，下次启动再试
    }
}

/**
 * pluginManager — getLyric 适配器（主进程）
 *
 * 在主进程中实现多步歌词获取逻辑：
 * 0. 检查 mediaMeta.associatedLyric——用户关联歌词优先
 * 1. 检查 musicItem.rawLrc——已有文本直接返回
 * 2. 读取本地同名 .lrc 文件（含翻译文件 -tr）
 * 3. 调用插件的 getLyric 方法（行级 rawLrc / translation / romanization，或结构化 lines）
 * 4. 如果插件无结果但有 lrcUrl，通过 HTTP 获取
 *
 * 此适配器在主进程运行（需要 fs 访问），通过 IPC 向渲染进程暴露。
 */

import fs from 'fs';
import path from 'path';
import axios from 'axios';
import iconv from 'iconv-lite';
import { isSameMedia } from '@common/mediaKey';
import { normalizeLyricLines } from './normalizeLyricLines';
import type { IMediaMetaProvider } from '@appTypes/infra/mediaMeta';
import type { IMusicItemProvider } from '@appTypes/infra/playlist';

/** getLyric 适配器所需的参数 */
export interface IGetLyricParams {
    musicItem: IMusic.IMusicItem;
    /** 额外歌词文件夹（来自配置），按名字匹配其中的 .lrc */
    lyricFolders?: string[];
}

/** 调用插件方法的函数类型 */
type CallPluginMethodFn = (params: {
    hash?: string;
    platform?: string;
    method: string;
    args: any[];
}) => Promise<any>;

/**
 * 插件 getLyric 的宿主超时（与移动端一致取 10 秒）。
 * 插件是第三方代码，返回的 Promise 可能永不结算；超时按「插件没给词」继续后续步骤，
 * 否则其后的取词步骤（本曲插件、lrcUrl 等）永远轮不到。超时不会中止插件自身的执行
 */
export const PLUGIN_LYRIC_TIMEOUT_MS = 10_000;

/** 调插件 getLyric，超时即 reject */
function callPluginGetLyric(
    callPluginMethod: CallPluginMethodFn,
    musicItem: IMusic.IMusicItem,
): Promise<any> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error('[getLyric] plugin timeout')),
            PLUGIN_LYRIC_TIMEOUT_MS,
        );
    });
    return Promise.race([
        callPluginMethod({ platform: musicItem.platform, method: 'getLyric', args: [musicItem] }),
        timeout,
    ]).finally(() => clearTimeout(timer));
}

/**
 * 安全地检查路径是否存在且是文件。
 */
function isFile(filePath: string): boolean {
    try {
        return fs.statSync(filePath).isFile();
    } catch {
        return false;
    }
}

/**
 * 获取歌曲的本地文件路径。
 *
 * 依次尝试：
 * 1. mediaMeta 中的 downloadData.path（已下载歌曲）
 * 2. musicItem.localPath（本地扫描歌曲）
 */
function getLocalPath(musicItem: IMusic.IMusicItem, mediaMeta: IMediaMetaProvider): string | null {
    const downloadData = mediaMeta.getDownloadData(musicItem.platform, String(musicItem.id));
    if (downloadData?.path) return downloadData.path;
    return musicItem.localPath ?? null;
}

// ─── 额外歌词文件夹 ───

/** 目录索引缓存：目录 → (规范化文件名 → 路径)，避免每次切歌都重新遍历整个歌词库 */
const folderIndexCache = new Map<string, { at: number; files: Map<string, string> }>();
const FOLDER_INDEX_TTL_MS = 60_000;
/** 向下查找层数：用户常按歌手/专辑分目录 */
const FOLDER_SCAN_MAX_DEPTH = 3;
/** 认作歌词文件的扩展名 */
const LYRIC_FILE_EXTS = new Set(['.lrc', '.txt']);

/**
 * 文件名规范化，用于跨来源比对：
 * 去掉 Windows 文件名不允许的字符、连续空白压成一个、去首尾空白、转小写。
 */
function normalizeLyricKey(name: string): string {
    return name
        .replace(/[\\/:*?"<>|]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*-\s*/g, '-') // 「歌手 - 歌名」与「歌手-歌名」视为同一个名字
        .trim()
        .toLowerCase();
}

/** 递归收集目录下的歌词文件，写成「规范化文件名 → 路径」的索引（同名先到先得） */
function collectLyricFiles(dir: string, out: Map<string, string>, depth: number): void {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return; // 目录不存在或没权限，当作空
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (depth < FOLDER_SCAN_MAX_DEPTH) collectLyricFiles(full, out, depth + 1);
            continue;
        }
        if (!LYRIC_FILE_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
        const key = normalizeLyricKey(path.parse(entry.name).name);
        if (key && !out.has(key)) out.set(key, full);
    }
}

/** 取目录索引，60 秒内复用 */
function getFolderIndex(dir: string): Map<string, string> {
    const cached = folderIndexCache.get(dir);
    if (cached && Date.now() - cached.at < FOLDER_INDEX_TTL_MS) return cached.files;
    const files = new Map<string, string>();
    collectLyricFiles(dir, files, 0);
    folderIndexCache.set(dir, { at: Date.now(), files });
    return files;
}

/**
 * 按内容判断编码并解码。
 *
 * 中文歌词文件很多是 GBK/GB18030（不是合法 UTF-8），直接按 UTF-8 读会整片变成问号；
 * 顺序：UTF-16 BOM → 严格 UTF-8 → GB18030（GBK 的超集）。
 */
function decodeLyricText(buf: Buffer): string {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(buf.subarray(2));
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(buf.subarray(2));
    }
    try {
        // fatal: 遇到非法字节序列直接抛错，不静默替换成 U+FFFD
        return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
        return iconv.decode(buf, 'gb18030');
    }
}

/** 读取歌词文件（自动编码），并去掉可能残留的 BOM，避免首行时间标签解析不出来 */
function readLyricFile(filePath: string): string {
    try {
        return decodeLyricText(fs.readFileSync(filePath)).replace(/^\uFEFF/, '');
    } catch {
        return '';
    }
}

/**
 * 候选歌词名，按精确度从高到低：音频文件名 → 「歌手 - 歌名」→ 歌名。
 * 已按 normalizeLyricKey 规范化并去重。
 */
function buildLyricNameCandidates(
    musicItem: IMusic.IMusicItem,
    localPath: string | null,
): string[] {
    const raw: string[] = [];
    if (localPath) raw.push(path.parse(localPath).name);

    const title = musicItem.title?.trim();
    const artist = musicItem.artist?.trim();
    if (title) {
        if (artist) {
            raw.push(`${artist} - ${title}`);
            raw.push(`${title} - ${artist}`); // 不少歌词库按「歌名-歌手」命名
        }
        raw.push(title);
    }

    const seen = new Set<string>();
    const candidates: string[] = [];
    for (const name of raw) {
        const key = normalizeLyricKey(name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        candidates.push(key);
    }
    return candidates;
}

/**
 * 在配置的歌词文件夹里按名字找歌词。
 * 命中后连带读取同名 `-tr` 翻译文件（与同目录同名 .lrc 的约定一致）。
 */
function findLyricInFolders(
    musicItem: IMusic.IMusicItem,
    localPath: string | null,
    folders: string[],
): ILyric.ILyricSource | null {
    const candidates = buildLyricNameCandidates(musicItem, localPath);
    if (!candidates.length) return null;

    for (const dir of folders) {
        if (!dir) continue;
        const index = getFolderIndex(dir);
        for (const name of candidates) {
            const filePath = index.get(name);
            if (!filePath) continue;

            const rawLrc = readLyricFile(filePath);
            if (!rawLrc.trim()) continue;

            const translationPath = index.get(`${name}-tr`);
            return {
                rawLrc,
                translation: translationPath ? readLyricFile(translationPath) : undefined,
            };
        }
    }
    return null;
}

/**
 * 把插件 getLyric 的返回值整理成歌词源；没有可用内容时返回 null。
 *
 * - 有结构化歌词（lines 已在 normalizer 校验过）：原文取自 lines，顶层字符串原样带上，
 *   选源与合并在解析时做
 * - 否则走行级：仅有翻译无原文时，将翻译提升为原文
 *
 * @param keepEmptyRawLrc 关联歌词路径沿用的旧行为：rawLrc 是空串（而非缺失）时不提升翻译
 */
function toLyricSource(
    source: ILyric.ILyricSource | null | undefined,
    keepEmptyRawLrc = false,
): ILyric.ILyricSource | null {
    if (!source) return null;
    const { rawLrc, translation, romanization, lines } = source;

    if (lines?.length) {
        return { rawLrc, translation, romanization, lines };
    }
    if (!rawLrc && !translation) return null;
    if (rawLrc) return { rawLrc, translation, romanization };
    return {
        rawLrc: keepEmptyRawLrc ? (rawLrc ?? translation) : translation,
        translation: undefined,
        romanization,
    };
}

/**
 * getLyric 适配器。
 * 按旧版 plugin-methods.ts 的 getLyric 逻辑，依次尝试多种获取方式。
 *
 * @param params 请求参数
 * @param callPluginMethod 调用插件方法的函数
 * @param mediaMeta mediaMeta DI 接口
 * @param musicItemProvider playlist DI 接口
 * @returns 歌词源结果，或 null
 */
export async function getLyricAdapter(
    params: IGetLyricParams,
    callPluginMethod: CallPluginMethodFn,
    mediaMeta: IMediaMetaProvider,
    musicItemProvider: IMusicItemProvider,
): Promise<ILyric.ILyricSource | null> {
    let musicItem = params.musicItem;
    let rawLrc = musicItem.rawLrc;
    let lrcUrl = musicItem.lrc;
    let translation: string | undefined;
    let romanization: string | undefined;

    // ─── Step 0: 用户关联歌词优先 ───
    const associated = mediaMeta.getAssociatedLyric(musicItem.platform, String(musicItem.id));
    if (associated) {
        // 0a: 有缓存的歌词文本，直接返回
        //     缓存里的 lines 读回时再校验一遍，无效就当没有
        let cachedLines: ILyric.ILyricLine[] | undefined;
        try {
            cachedLines = normalizeLyricLines(associated.lines);
        } catch {
            cachedLines = undefined;
        }
        if (associated.rawLrc || cachedLines) {
            return {
                rawLrc: associated.rawLrc,
                translation: associated.translation,
                romanization: associated.romanization,
                lines: cachedLines,
            };
        }

        // 0b: 有关联的 musicItem 但无缓存文本，调用其所属插件的 getLyric
        //     自引用保护：关联歌曲不能是自己（避免死循环）
        if (associated.musicItem && !isSameMedia(associated.musicItem, musicItem)) {
            try {
                const linkedSource = toLyricSource(
                    await callPluginGetLyric(callPluginMethod, associated.musicItem),
                    true,
                );

                if (linkedSource) {
                    // 回写缓存到 mediaMeta，下次无需再调插件
                    mediaMeta.setMeta(musicItem.platform, String(musicItem.id), {
                        associatedLyric: {
                            musicItem: associated.musicItem,
                            ...linkedSource,
                        },
                    });

                    return linkedSource;
                }
            } catch {
                // 关联歌词插件调用失败或超时，继续后续步骤
            }
        }
    }

    // ─── Step 1: musicItem 自身已有 rawLrc，直接返回 ───
    if (rawLrc) {
        return {
            rawLrc,
            lrc: lrcUrl,
        };
    }

    // 播放队列等处传入的多是只含展示字段的精简条目，同名歌词文件和插件 getLyric 可能依赖其余字段
    // （如 localPath），用 DB 中的完整数据补全，调用方传入的字段优先
    const raw = musicItemProvider.getRawMusicItem(musicItem.platform, String(musicItem.id));
    if (raw) {
        musicItem = { ...raw, ...musicItem };
        // 精简条目不带 lrc 时，用完整数据里的歌词链接作 Step 4 兜底（同样调用方字段优先）
        lrcUrl = musicItem.lrc;
    }

    // ─── Step 2: 读取本地同名 .lrc 文件 ───
    const localPath = getLocalPath(musicItem, mediaMeta);
    if (localPath) {
        const fileName = path.parse(localPath).name;
        const lrcPathWithoutExt = path.resolve(localPath, `../${fileName}`);
        const lrcTranslationPathWithoutExt = path.resolve(localPath, `../${fileName}-tr`);
        const exts = ['.lrc', '.LRC', '.txt'];

        for (const ext of exts) {
            const lrcFilePath = lrcPathWithoutExt + ext;
            if (isFile(lrcFilePath)) {
                rawLrc = readLyricFile(lrcFilePath);

                const trFilePath = lrcTranslationPathWithoutExt + ext;
                if (isFile(trFilePath)) {
                    translation = readLyricFile(trFilePath);
                }

                if (rawLrc) {
                    return {
                        rawLrc,
                        translation,
                        lrc: lrcUrl,
                    };
                }
            }
        }
    }

    // ─── Step 2.5: 配置的歌词文件夹（按文件名 / 歌手-歌名 / 歌名匹配） ───
    if (params.lyricFolders?.length) {
        const folderSource = findLyricInFolders(musicItem, localPath, params.lyricFolders);
        if (folderSource) {
            return { ...folderSource, lrc: lrcUrl };
        }
    }

    // ─── Step 3: 调用插件 getLyric ───
    try {
        const lrcSource = await callPluginGetLyric(callPluginMethod, musicItem);

        const pluginSource = toLyricSource(lrcSource);
        if (pluginSource) return pluginSource;

        lrcUrl = lrcSource?.lrc || lrcUrl;
        translation = lrcSource?.translation;
        romanization = lrcSource?.romanization;
    } catch {
        // 插件获取歌词失败或超时，继续下一步
    }

    // ─── Step 4: 通过 lrcUrl 远程获取 ───
    if (lrcUrl) {
        try {
            const resp = await axios.get(lrcUrl, { timeout: 5000 });
            rawLrc = resp.data;

            return {
                rawLrc,
                lrc: lrcUrl,
                translation,
                romanization,
            };
        } catch {
            // 远程获取失败
        }
    }

    return null;
}

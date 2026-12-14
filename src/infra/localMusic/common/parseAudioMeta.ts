/**
 * 共享的音频文件元数据解析函数。
 *
 * 统一 music-metadata 调用 + CJK 编码修正逻辑，
 * 供 localPlugin（导入）和 metadataParser（扫描）共同使用。
 */

import type { ICommonTagsResult, IFormat, ILyricsTag, IPicture } from 'music-metadata';
import type { IAudioFormat } from '@appTypes/infra/localMusic';

export interface ParseAudioMetaOptions {
    /** 跳过封面提取（扫描场景可设为 true 以提升性能） */
    skipCovers?: boolean;
    /** 跳过歌词提取 */
    skipLyrics?: boolean;
}

export interface ParsedAudioMeta {
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
    /** base64 data URI，仅在 skipCovers 为 false 时可能有值 */
    artwork?: string;
    /** 原始歌词文本，仅在 skipLyrics 为 false 时可能有值 */
    rawLrc?: string;
    /** 编码参数 */
    audio?: IAudioFormat;
}

/** 编码短名：MP4 的 container 是 ftyp 品牌列表（如 M4A/isom/iso2），按编码区分 AAC / ALAC */
function getCodecName({ container = '', codec = '' }: IFormat): string | undefined {
    if (container === 'FLAC') return 'FLAC';
    if (container === 'MPEG') return 'MP3';
    if (container === 'WAVE') return 'WAV';
    if (codec.startsWith('Vorbis')) return 'Vorbis';
    if (container.startsWith('ADTS')) return 'AAC';
    if (container === 'ASF/audio') return 'WMA';
    if (container.startsWith("Monkey's Audio")) return 'APE';
    if (codec === 'ALAC') return 'ALAC';
    if (codec.startsWith('MPEG-4/')) return 'AAC';
    return codec || container || undefined;
}

function getAudioFormat(format: IFormat): IAudioFormat {
    return {
        codec: getCodecName(format),
        lossless: format.lossless,
        bitrate: format.bitrate ? Math.round(format.bitrate) : undefined,
        sampleRate: format.sampleRate,
        bitsPerSample: format.bitsPerSample,
        channels: format.numberOfChannels,
    };
}

function getB64Picture(picture: IPicture): string {
    return `data:${picture.format};base64,${Buffer.from(picture.data).toString('base64')}`;
}

/** 中日韩文字（含假名、谚文），用来判断解码结果是不是正常文本 */
const CJK_CHAR_REG = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/**
 * 判断解码结果是否像正常中文文本：
 * 不含替换符/控制符，且至少有 2 个中日韩文字。
 *
 * 要求 ≥2 个汉字是为了避免误伤：像 「ÄÖ」 这种本身合法的拉丁字母名字，
 * 两个高位字节按 GB18030 也能碰巧拼成一个汉字。
 */
function looksLikeReadableChinese(value: string): boolean {
    let cjkCount = 0;
    for (const ch of value) {
        const code = ch.codePointAt(0)!;
        // 替换符、C0 控制符（保留可见的制表/换行）、C1 控制符：出现即说明解坏了
        const isGarbage =
            code === 0xfffd ||
            (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
            (code >= 0x7f && code <= 0x9f);
        if (isGarbage) return false;
        if (CJK_CHAR_REG.test(ch)) cjkCount += 1;
    }
    return cjkCount >= 2;
}

/**
 * Windows-1252 在 0x80–0x9F 区间的字符 → 原始字节。
 * music-metadata 按 cp1252 解标签时，字节 0x9F 会变成 Ÿ（U+0178）这类超出 latin1 范围的字符，
 * 直接 Buffer.from(x, 'latin1') 会被截断，所以要先映射回真正的字节。
 */
const CP1252_EXTRA_BYTES: Record<string, number> = {
    '\u20ac': 0x80,
    '\u201a': 0x82,
    '\u0192': 0x83,
    '\u201e': 0x84,
    '\u2026': 0x85,
    '\u2020': 0x86,
    '\u2021': 0x87,
    '\u02c6': 0x88,
    '\u2030': 0x89,
    '\u0160': 0x8a,
    '\u2039': 0x8b,
    '\u0152': 0x8c,
    '\u017d': 0x8e,
    '\u2018': 0x91,
    '\u2019': 0x92,
    '\u201c': 0x93,
    '\u201d': 0x94,
    '\u2022': 0x95,
    '\u2013': 0x96,
    '\u2014': 0x97,
    '\u02dc': 0x98,
    '\u2122': 0x99,
    '\u0161': 0x9a,
    '\u203a': 0x9b,
    '\u0153': 0x9c,
    '\u017e': 0x9e,
    '\u0178': 0x9f,
};

/**
 * 把可能由单字节解码得到的字符串还原成原始字节。
 * 出现单字节解码不可能产生的字符（例如真正的中文）时返回 null。
 */
function toSingleByteBuffer(value: string): Buffer | null {
    const bytes = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code <= 0xff) {
            bytes[i] = code;
            continue;
        }
        const mapped = CP1252_EXTRA_BYTES[value[i]];
        if (mapped === undefined) return null;
        bytes[i] = mapped;
    }
    return Buffer.from(bytes);
}

/**
 * 修正单个字段被按 latin1 错解的乱码。
 *
 * 有些标签声明是 latin1，实际字节却是 UTF-8 或 GBK，music-metadata 照声明解出来就是
 * 「çº¯éŸ³」「ÀîÈÙºÆ」这类乱码。它们的共同点是所有字符都能唯一映射回单字节
 * （latin1 或 cp1252 的 0x80–0x9F 扩展区）；已经正确解出的中文映射不回去，会原样返回，不会被二次破坏。
 *
 * 这也修掉了旧逻辑的问题：旧逻辑先全局猜一个编码，再把标题/艺术家/专辑**一起**按该编码重解，
 * 导致本来就正确的字段（如已正确解出的标题）被 Buffer.from(x, 'latin1') 截断成乱码。
 */
export async function repairLatin1Mojibake(value: string): Promise<string> {
    if (!value) return value;
    // 还原成单字节；还原不回去说明里面是真正的中文等文字，按声明编码已解对，不动
    const bytes = toSingleByteBuffer(value);
    if (!bytes) return value;
    // 纯 ASCII：无需处理
    if (!bytes.some((b) => b >= 0x80)) return value;

    const iconv = await import('iconv-lite');

    // 1) 优先按 UTF-8 严格解码（声明 latin1、实际写 UTF-8 的情况很常见）
    try {
        const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (looksLikeReadableChinese(utf8)) return utf8;
    } catch {
        // 不是合法 UTF-8，继续尝试中文编码
    }

    // 2) 中文编码：默认 GB18030（GBK/GB2312 的超集）；jschardet 认出 Big5 时用 Big5
    const jschardet = await import('jschardet');
    const detected = jschardet.detect(value, { minimumThreshold: 0.4 }).encoding;
    const encoding = detected && /big5/i.test(detected) ? 'big5' : 'gb18030';
    const decoded = iconv.decode(bytes, encoding);
    return looksLikeReadableChinese(decoded) ? decoded : value;
}

/**
 * 逐字段修正 CJK 元数据里的 latin1 错解。
 * 标题、艺术家、专辑与内嵌歌词各自判断、各自修复，互不影响。
 */
async function fixCJKEncoding(common: ICommonTagsResult): Promise<void> {
    const fields: Array<'title' | 'artist' | 'album'> = ['title', 'artist', 'album'];
    for (const key of fields) {
        const value = common[key];
        if (typeof value !== 'string') continue;
        const fixed = await repairLatin1Mojibake(value);
        if (fixed !== value) common[key] = fixed;
    }

    if (common.lyrics) {
        for (const lyric of common.lyrics) {
            if (lyric.text) lyric.text = await repairLatin1Mojibake(lyric.text);
            for (const line of lyric.syncText ?? []) {
                line.text = await repairLatin1Mojibake(line.text);
            }
        }
    }
}

/**
 * 判断标签里的标题是否是「被写坏的占位串」，这类文件需要回退到文件名。
 *
 * 两种真实来源：
 * 1. 软件下载的歌曲把 "kuwo" 同时写进 标题/歌手/专辑 三元组（或至少 标题=歌手）；
 * 2. ffmpeg 转码残留的随机串，如 "cXcY@FRDS"：纯 ASCII、无空格、大小写交替频繁或带 @ 之类符号。
 */
export function isJunkTagTitle(
    title: string | undefined,
    artist?: string,
    album?: string,
): boolean {
    const value = title?.trim();
    if (!value) return false;

    // 小写 ASCII 短串且与歌手或专辑字段完全相同 → 下载源统一写的占位符
    const sameAsOther = (other?: string) => !!other && other === value;
    if (/^[a-z0-9._-]{2,16}$/.test(value) && (sameAsOther(artist) || sameAsOther(album))) {
        return true;
    }

    // 随机串：可打印 ASCII、不含空格
    if (!/^[\x21-\x7e]{4,32}$/.test(value)) return false;
    if (/[@#$%^&*~`]/.test(value)) return true;

    const letters = value.replace(/[^A-Za-z]/g, '');
    if (letters.length < 4) return false;
    let transitions = 0;
    for (let i = 1; i < letters.length; i++) {
        const prev = letters[i - 1];
        const cur = letters[i];
        if ((prev === prev.toLowerCase()) !== (cur === cur.toLowerCase())) transitions += 1;
    }
    return transitions >= 3;
}

/**
 * 丢弃被写坏的标签：标题是占位符/随机串时清掉，标题回退到文件名；
 * 同一占位串写进歌手/专辑的也一并清掉，真实字段（如专辑名）保留。
 */
function dropJunkTags(common: ICommonTagsResult): void {
    const title = common.title?.trim();
    if (!isJunkTagTitle(title, common.artist, common.album)) return;

    const isSameJunk = (value?: string) =>
        !!value && !!title && value.trim() === title && /^[\x21-\x7e]{2,32}$/.test(title);

    if (isSameJunk(common.artist)) common.artist = undefined;
    if (isSameJunk(common.album)) common.album = undefined;
    if (common.artist && isJunkTagTitle(common.artist, title, common.album)) {
        common.artist = undefined;
    }
    common.title = undefined;
}

/** 毫秒 → [mm:ss.xxx] */
function formatLrcTime(ms: number): string {
    const min = String(Math.floor(ms / 60000)).padStart(2, '0');
    const sec = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
    return `[${min}:${sec}]`;
}

/** 只解析编码参数：不读封面，不逐帧计算时长。解析失败时返回 undefined */
export async function parseAudioFormat(filePath: string): Promise<IAudioFormat | undefined> {
    try {
        const { parseFile } = await import('music-metadata');
        const metadata = await parseFile(filePath, { skipCovers: true });
        return metadata.format ? getAudioFormat(metadata.format) : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 解析音频文件的元数据（标题、艺术家、专辑、时长、封面、歌词）。
 *
 * 内部统一处理 CJK 编码修正。解析失败时返回空对象（由调用方决定 fallback）。
 */
export async function parseAudioMeta(
    filePath: string,
    options?: ParseAudioMetaOptions,
): Promise<ParsedAudioMeta> {
    const { skipCovers = false, skipLyrics = false } = options ?? {};

    try {
        const { parseFile, TimestampFormat } = await import('music-metadata');
        const metadata = await parseFile(filePath, {
            duration: true,
            skipCovers,
        });
        const common = metadata?.common;
        if (!common) return {};

        await fixCJKEncoding(common);
        dropJunkTags(common);

        const result: ParsedAudioMeta = {};

        if (common.title) result.title = common.title;
        if (common.artist) result.artist = common.artist;
        if (common.album) result.album = common.album;
        if (metadata.format?.duration) result.duration = metadata.format.duration;
        if (metadata.format) result.audio = getAudioFormat(metadata.format);

        if (!skipCovers && common.picture?.[0]) {
            result.artwork = getB64Picture(common.picture[0]);
        }

        if (!skipLyrics && common.lyrics?.length) {
            // music-metadata 会把 LRC 格式的歌词标签解析为 syncText，并去掉 text 中的时间戳
            const toLrc = (lyric: ILyricsTag) =>
                lyric.timeStampFormat === TimestampFormat.milliseconds &&
                lyric.syncText?.length &&
                lyric.syncText.every((line) => line.timestamp !== undefined)
                    ? lyric.syncText
                          .map((line) => `${formatLrcTime(line.timestamp!)}${line.text}`)
                          .join('\n')
                    : (lyric.text ?? '');
            const lrc = common.lyrics.map(toLrc).join('');
            if (lrc) result.rawLrc = lrc;
        }

        return result;
    } catch {
        return {};
    }
}

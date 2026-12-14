import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repairLatin1Mojibake, isJunkTagTitle } from './parseAudioMeta';

/**
 * repairLatin1Mojibake 的用例都来自真实歌曲文件：
 * 标签声明成 latin1、实际字节是 GBK 或 UTF-8，music-metadata 照声明解出来就是这些乱码。
 */
describe('repairLatin1Mojibake: 标签编码修复', () => {
    it('GBK 字节被当成 latin1：歌手名能还原', async () => {
        assert.equal(await repairLatin1Mojibake('ÀîÈÙºÆ'), '李荣浩');
        assert.equal(await repairLatin1Mojibake('2009Äê12ÔÂÐÂ¸èËÙµÝ'), '2009年12月新歌速递');
    });

    it('UTF-8 字节被当成 latin1 / cp1252：内嵌歌词能还原', async () => {
        // 贴图里那句内嵌歌词「纯音乐」被 music-metadata 按 cp1252 解出来的原样：
        // 其中字节 0x9F 变成了 Ÿ（U+0178），需要先映射回字节再按 UTF-8 解
        const mojibake = '\u00e7\u00ba\u00af\u00e9\u0178\u00b3\u00e4\u00b9\u0090';
        assert.equal(await repairLatin1Mojibake(mojibake), '纯音乐');
    });

    it('已经正确解出的中文原样返回，不会被二次破坏', async () => {
        // 旧逻辑会把这类字符串按 latin1 截断，产生 \\x01W 这样的乱码
        for (const text of ['老街', '蜗居', '在其中 纯音乐版', '轻音乐', '李荣浩']) {
            assert.equal(await repairLatin1Mojibake(text), text);
        }
    });

    it('带重音字母的拉丁人名不会被误判成中文', async () => {
        for (const text of ['Beyoncé', 'Björk', 'ÄÖ', 'Café del Mar']) {
            assert.equal(await repairLatin1Mojibake(text), text);
        }
    });

    it('纯 ASCII 与空串直接返回', async () => {
        assert.equal(await repairLatin1Mojibake('Studio'), 'Studio');
        assert.equal(await repairLatin1Mojibake(''), '');
    });
});

describe('isJunkTagTitle: 占位/随机标题判定', () => {
    it('下载源写的占位串（kuwo）会被识别', () => {
        assert.equal(isJunkTagTitle('kuwo', 'kuwo', 'kuwo'), true);
        assert.equal(isJunkTagTitle('kuwo', 'kuwo', ''), true);
        assert.equal(isJunkTagTitle('kuwo', 'kuwo', '第二人生(明日版)'), true);
    });

    it('大小写交替频繁或带符号的随机串会被识别', () => {
        assert.equal(isJunkTagTitle('cXcY@FRDS', ''), true);
        assert.equal(isJunkTagTitle('aBcDeFg', ''), true);
    });

    it('正常标题不会被误判', () => {
        assert.equal(isJunkTagTitle('Sanctus', 'Libera,Robert Prizeman', 'Eternal'), false);
        assert.equal(isJunkTagTitle('Bud', 'Bud'), false);
        assert.equal(isJunkTagTitle('Moonlight', 'xxx'), false);
        assert.equal(isJunkTagTitle('老街', '李荣浩'), false);
        assert.equal(isJunkTagTitle('', ''), false);
        assert.equal(isJunkTagTitle(undefined), false);
    });
});

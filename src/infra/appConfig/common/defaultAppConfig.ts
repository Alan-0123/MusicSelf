/**
 * appConfig — 默认配置值
 *
 * 提供应用配置的默认值，作为配置加载失败或重置时的回退。
 */
import type { IAppConfig } from '@appTypes/infra/appConfig';

const defaultAppConfig: IAppConfig = {
    '$schema-version': 1,
    'playMusic.whenQualityMissing': 'lower',
    'playMusic.defaultQuality': 'standard',
    'playMusic.clickMusicList': 'replace',
    'playMusic.caseSensitiveInSearch': false,
    'playMusic.playError': 'skip',
    'playMusic.whenDeviceRemoved': 'play',
    'normal.taskbarThumb': 'window',
    'normal.closeBehavior': 'minimize',
    'normal.checkUpdate': false,
    'normal.maxHistoryLength': 30,
    'download.defaultQuality': 'standard',
    'download.whenQualityMissing': 'lower',
    'download.fileNameTemplate': '{artist} - {title}',
    'lyric.enableDesktopLyric': false,
    'lyric.alwaysOnTop': true,
    'lyric.lockLyric': false,
    'lyric.fontData': null,
    'lyric.fontColor': '#ffffff',
    // 白色 40% 不透明度：与加入该设置前、字体颜色为默认白色时的未唱颜色相同
    'lyric.unplayedColor': '#ffffff66',
    'lyric.enableStroke': true,
    'lyric.strokeColor': '#f5c542',
    'lyric.fontSize': 48,
    'lyric.showTranslation': true,
    'lyric.showRomanization': false,
    'lyric.doubleLine': false,
    'lyric.searchFolders': [],
    'shortCut.enableLocal': true,
    'shortCut.enableGlobal': false,
    // 按键格式与设置页录制的格式一致（空格存为 ' '）
    'shortCut.shortcuts': {
        'play/pause': { local: [' '] },
        'skip-previous': { local: ['CmdOrCtrl', 'ArrowLeft'] },
        'skip-next': { local: ['CmdOrCtrl', 'ArrowRight'] },
        'toggle-desktop-lyric': {},
        'volume-up': {},
        'volume-down': {},
        'like/dislike': {},
        'toggle-minimode': {},
    },
    'download.concurrency': 5,
    'download.interval': 0,
    'download.intervalJitter': 0,
    'normal.musicListHideColumns': ['duration'],
    'backup.resumeBehavior': 'append',
    'normal.language': 'zh-CN',
    'normal.launchAtLogin': false,
    'normal.reduceEffects': false,
    // 上游仓库里的 CustomTrayMenu.node 预编译二进制缺少 initialize 导出，
    // 加载必然失败；默认关掉，走 Electron 标准托盘菜单（菜单功能不受影响）
    'normal.useCustomTrayMenu': false,
};

export default defaultAppConfig;

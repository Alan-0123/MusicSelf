import { useCallback, useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Trash2 } from 'lucide-react';
import { cn } from '@common/cn';
import { SettingsCard } from '../components/SettingsCard';
import { SettingRow } from '../components/SettingRow';
import { Toggle } from '@renderer/mainWindow/components/ui/Toggle';
import { Select, type SelectOption } from '@renderer/mainWindow/components/ui/Select';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import appConfig from '@infra/appConfig/renderer';
import systemUtil from '@infra/systemUtil/renderer';

const COLOR_SWATCHES = [
    '#ffffff',
    '#34d399',
    '#a78bfa',
    '#f472b6',
    '#60a5fa',
    '#facc15',
    '#f97316',
];

/** 未播放颜色的默认值（白色 40% 不透明度）；色块里放在最前，改过之后也能一键回到默认观感 */
const UNPLAYED_COLOR_DEFAULT = '#ffffff66';
const UNPLAYED_COLOR_SWATCHES = [UNPLAYED_COLOR_DEFAULT, ...COLOR_SWATCHES];

const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 80;

/**
 * 歌词设置
 *
 * 配置项：enableDesktopLyric、alwaysOnTop、lockLyric、showTranslation、showRomanization、doubleLine、
 *         fontData、fontColor、unplayedColor、enableStroke、strokeColor、fontSize
 */
export function LyricSection() {
    const { t } = useTranslation();
    const [enableDesktopLyric, setEnableDesktopLyric] = useConfigValue('lyric.enableDesktopLyric');
    const [alwaysOnTop, setAlwaysOnTop] = useConfigValue('lyric.alwaysOnTop');
    const [lockLyric, setLockLyric] = useConfigValue('lyric.lockLyric');
    const [showTranslation, setShowTranslation] = useConfigValue('lyric.showTranslation');
    const [showRomanization, setShowRomanization] = useConfigValue('lyric.showRomanization');
    const [doubleLine, setDoubleLine] = useConfigValue('lyric.doubleLine');
    const [fontData, setFontData] = useConfigValue('lyric.fontData');
    const [fontColor, setFontColor] = useConfigValue('lyric.fontColor');
    const [unplayedColor, setUnplayedColor] = useConfigValue('lyric.unplayedColor');
    const [enableStroke, setEnableStroke] = useConfigValue('lyric.enableStroke');
    const [strokeColor, setStrokeColor] = useConfigValue('lyric.strokeColor');
    const [fontSize, setFontSize] = useConfigValue('lyric.fontSize');
    const [searchFolders, setSearchFolders] = useConfigValue('lyric.searchFolders');

    const lyricFolders = searchFolders ?? [];

    // ── 额外歌词文件夹：选目录、去掉某一项 ──
    const handleAddLyricFolder = useCallback(async () => {
        const result = await systemUtil.showOpenDialog({ properties: ['openDirectory'] });
        const picked = result.filePaths?.[0];
        if (result.canceled || !picked) return;
        // Windows 路径不区分大小写，避免同一个目录被加两次
        if (lyricFolders.some((folder) => folder.toLowerCase() === picked.toLowerCase())) return;
        setSearchFolders([...lyricFolders, picked]);
    }, [lyricFolders, setSearchFolders]);

    const handleRemoveLyricFolder = useCallback(
        (target: string) => {
            setSearchFolders(lyricFolders.filter((folder) => folder !== target));
        },
        [lyricFolders, setSearchFolders],
    );

    // ── 本地字体列表 ──
    const [fontOptions, setFontOptions] = useState<SelectOption[]>([
        { value: '', label: t('settings.lyric.font_default') },
    ]);
    const fontFamilyMapRef = useRef<Map<string, FontData>>(new Map());

    useEffect(() => {
        let cancelled = false;

        async function loadFonts() {
            try {
                if (!window.queryLocalFonts) return;
                const fonts = await window.queryLocalFonts();
                if (cancelled) return;

                const familyMap = new Map<string, FontData>();
                const options: SelectOption[] = [
                    { value: '', label: t('settings.lyric.font_default') },
                ];
                for (const font of fonts) {
                    if (!familyMap.has(font.family)) {
                        familyMap.set(font.family, {
                            family: font.family,
                            fullName: font.fullName,
                            postscriptName: font.postscriptName,
                            style: font.style,
                        });
                        options.push({ value: font.family, label: font.family });
                    }
                }
                fontFamilyMapRef.current = familyMap;
                setFontOptions(options);
            } catch {
                // 用户拒绝权限或 API 不可用
            }
        }

        loadFonts();
        return () => {
            cancelled = true;
        };
    }, []);

    const handleFontChange = useCallback(
        (family: string) => {
            if (!family) {
                // 直接使用 appConfig.setConfig 规避 hook setter 的 NonNullable 约束
                appConfig.setConfig({ 'lyric.fontData': null });
            } else {
                const realFontData = fontFamilyMapRef.current.get(family);
                if (realFontData) {
                    setFontData(realFontData);
                }
            }
        },
        [setFontData],
    );

    // 字号使用本地缓冲 + blur 提交
    const [localFontSize, setLocalFontSize] = useState<string>(() => String(fontSize ?? 54));

    useEffect(() => {
        setLocalFontSize(String(fontSize ?? 54));
    }, [fontSize]);

    const handleFontSizeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setLocalFontSize(e.target.value);
    }, []);

    const commitFontSize = useCallback(
        (val: number) => {
            const clamped = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, val));
            setFontSize(clamped);
            setLocalFontSize(String(clamped));
        },
        [setFontSize],
    );

    const handleFontSizeBlur = useCallback(() => {
        const v = Number(localFontSize);
        if (!Number.isNaN(v) && v >= FONT_SIZE_MIN && v <= FONT_SIZE_MAX) {
            setFontSize(v);
        } else {
            // 回退到当前配置值
            setLocalFontSize(String(fontSize ?? 54));
        }
    }, [localFontSize, fontSize, setFontSize]);

    const handleFontSizeKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
        }
    }, []);

    return (
        <>
            <SettingsCard
                title={t('settings.section_name.lyric')}
                subtitle={t('settings.lyric.subtitle')}
            >
                <SettingRow
                    label={t('settings.lyric.enable_desktop_label')}
                    description={t('settings.lyric.enable_desktop_desc')}
                    control={
                        <Toggle
                            checked={enableDesktopLyric ?? false}
                            onChange={setEnableDesktopLyric}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.lyric.always_on_top_label')}
                    description={t('settings.lyric.always_on_top_desc')}
                    control={<Toggle checked={alwaysOnTop ?? false} onChange={setAlwaysOnTop} />}
                />
                <SettingRow
                    label={t('settings.lyric.lock_label')}
                    description={t('settings.lyric.lock_desc')}
                    control={<Toggle checked={lockLyric ?? false} onChange={setLockLyric} />}
                />
                <SettingRow
                    label={t('settings.lyric.show_translation_label')}
                    description={t('settings.lyric.show_translation_desc')}
                    control={
                        <Toggle checked={showTranslation ?? true} onChange={setShowTranslation} />
                    }
                />
                <SettingRow
                    label={t('settings.lyric.show_romanization_label')}
                    description={t('settings.lyric.show_romanization_desc')}
                    control={
                        <Toggle
                            checked={showRomanization ?? false}
                            onChange={setShowRomanization}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.lyric.double_line_label')}
                    description={t('settings.lyric.double_line_desc')}
                    control={<Toggle checked={doubleLine ?? false} onChange={setDoubleLine} />}
                />
                <SettingRow
                    label={t('settings.lyric.font_label')}
                    description={t('settings.lyric.font_desc')}
                    control={
                        <Select
                            value={fontData?.family ?? ''}
                            options={fontOptions}
                            onChange={handleFontChange}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.lyric.font_size_label')}
                    description={t('settings.lyric.font_size_desc')}
                    control={
                        <div className="p-setting__font-size-stepper">
                            <button
                                type="button"
                                className="p-setting__font-size-step-btn"
                                disabled={(fontSize ?? 54) <= FONT_SIZE_MIN}
                                onClick={() => commitFontSize((fontSize ?? 54) - 1)}
                            >
                                −
                            </button>
                            <input
                                type="text"
                                inputMode="numeric"
                                className="p-setting__font-size-input"
                                value={localFontSize}
                                onChange={handleFontSizeChange}
                                onBlur={handleFontSizeBlur}
                                onKeyDown={handleFontSizeKeyDown}
                            />
                            <button
                                type="button"
                                className="p-setting__font-size-step-btn"
                                disabled={(fontSize ?? 54) >= FONT_SIZE_MAX}
                                onClick={() => commitFontSize((fontSize ?? 54) + 1)}
                            >
                                +
                            </button>
                        </div>
                    }
                />
                <SettingRow
                    label={t('settings.lyric.font_color_label')}
                    description={t('settings.lyric.font_color_desc')}
                    control={<ColorPicker value={fontColor ?? '#ffffff'} onChange={setFontColor} />}
                />
                <SettingRow
                    label={t('settings.lyric.unplayed_color_label')}
                    description={t('settings.lyric.unplayed_color_desc')}
                    control={
                        <ColorPicker
                            // 配置按不可信处理：手改成非字符串时不交给取色器（正则会抛错让整页渲染失败）
                            value={
                                typeof unplayedColor === 'string'
                                    ? unplayedColor
                                    : UNPLAYED_COLOR_DEFAULT
                            }
                            swatches={UNPLAYED_COLOR_SWATCHES}
                            onChange={setUnplayedColor}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.lyric.stroke_label')}
                    description={t('settings.lyric.stroke_desc')}
                    control={<Toggle checked={enableStroke ?? true} onChange={setEnableStroke} />}
                />
                {(enableStroke ?? true) && (
                    <SettingRow
                        label={t('settings.lyric.stroke_color_label')}
                        description={t('settings.lyric.stroke_color_desc')}
                        control={
                            <ColorPicker
                                value={strokeColor ?? '#f5c542'}
                                onChange={setStrokeColor}
                            />
                        }
                    />
                )}
            </SettingsCard>

            {/* 额外歌词文件夹：本地没有同名 .lrc 时，到这些目录里按名字找 */}
            <SettingsCard
                title={t('settings.lyric.search_folder_title')}
                subtitle={t('settings.lyric.search_folder_desc')}
            >
                <div className="p-setting__folder-list">
                    {lyricFolders.length === 0 && (
                        <div className="p-setting__folder-empty">
                            {t('settings.lyric.search_folder_empty')}
                        </div>
                    )}
                    {lyricFolders.map((folder) => (
                        <div className="p-setting__path-picker" key={folder}>
                            <div
                                className="p-setting__path-display p-setting__path-display--grow"
                                title={folder}
                            >
                                {folder}
                            </div>
                            <Button
                                variant="icon"
                                size="sq"
                                icon={<FolderOpen width={16} height={16} />}
                                onClick={() => systemUtil.openPath(folder)}
                            />
                            <Button
                                variant="icon"
                                size="sq"
                                icon={<Trash2 width={16} height={16} />}
                                onClick={() => handleRemoveLyricFolder(folder)}
                            />
                        </div>
                    ))}
                    <div className="p-setting__folder-actions">
                        <Button variant="secondary" size="sm" onClick={handleAddLyricFolder}>
                            {t('settings.lyric.search_folder_add')}
                        </Button>
                    </div>
                </div>
            </SettingsCard>
        </>
    );
}

/** 内联颜色选择器 — 原生 color input 使用 onBlur 提交 */
function ColorPicker({
    value,
    swatches = COLOR_SWATCHES,
    onChange,
}: {
    value: string;
    swatches?: string[];
    onChange: (color: string) => void;
}) {
    const [localColor, setLocalColor] = useState(value);

    useEffect(() => {
        setLocalColor(value);
    }, [value]);

    const handleNativeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setLocalColor(e.target.value);
    }, []);

    const handleNativeBlur = useCallback(() => {
        if (localColor !== value) {
            onChange(localColor);
        }
    }, [localColor, value, onChange]);

    // 原生取色器只认 #rrggbb：带透明度的 8 位色（未播放颜色的默认值）只把颜色部分交给它，
    // 否则旧内核（Win7 版）会显示成黑色
    const nativeColor = /^#[0-9a-f]{8}$/i.test(localColor) ? localColor.slice(0, 7) : localColor;

    return (
        <div className="p-setting__color-picker">
            <input
                type="color"
                value={nativeColor}
                onChange={handleNativeChange}
                onBlur={handleNativeBlur}
                className="p-setting__color-input"
            />
            <div className="p-setting__color-swatches">
                {swatches.map((color) => (
                    <button
                        type="button"
                        key={color}
                        className={cn(
                            'p-setting__color-swatch-btn',
                            value === color && 'is-selected',
                        )}
                        style={{ backgroundColor: color }}
                        onClick={() => onChange(color)}
                    />
                ))}
            </div>
        </div>
    );
}

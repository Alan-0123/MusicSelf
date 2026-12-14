import { useTranslation } from 'react-i18next';
import { SettingsCard } from '../components/SettingsCard';
import { A } from '@renderer/mainWindow/components/ui/A';

/** 上游项目（AGPL-3.0，本地自用版保留来源与协议信息） */
const UPSTREAM_REPO = 'https://github.com/maotoumao/MusicFreeDesktop';
const LICENSE_URL = `${UPSTREAM_REPO}/blob/master/LICENSE`;

/**
 * AboutSection — 「关于」卡片
 *
 * 本地自用版：去掉上游的检查更新入口与作者社交账号，只保留版本、协议与来源。
 */
export function AboutSection() {
    const { t } = useTranslation();

    return (
        <SettingsCard title={t('settings.about.title')} subtitle={t('settings.about.subtitle')}>
            <div className="p-setting__about-grid">
                <div className="p-setting__about-column">
                    <InfoRow
                        label={t('settings.about.current_version_label')}
                        value={`v${globalContext.appVersion}`}
                    />
                    <LinkRow label="License" text="AGPL-3.0" url={LICENSE_URL} />
                </div>
                <div className="p-setting__about-column">
                    <LinkRow label="上游项目" text="MusicFreeDesktop" url={UPSTREAM_REPO} />
                </div>
            </div>
        </SettingsCard>
    );
}

function InfoRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="p-setting__info-row">
            <span className="p-setting__info-label">{label}</span>
            <span className="p-setting__info-value">{value}</span>
        </div>
    );
}

function LinkRow({ label, text, url }: { label: string; text: string; url: string }) {
    return (
        <div className="p-setting__info-row">
            <span className="p-setting__info-label">{label}</span>
            <A href={url}>{text}</A>
        </div>
    );
}

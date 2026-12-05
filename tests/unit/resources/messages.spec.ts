import { RESOURCE_ERROR_CODES } from '@/resources/errors';
import {
    LOADING_CODES,
    SAVE_DISABLED_REASONS,
    STATUS_WARNING_CODES,
} from '@/resources/types';
import {
    ERROR_TEXT_KEYS,
    FOLDER_HINT_CODES,
    FOLDER_HINT_TEXT_KEYS,
    LOADING_TEXT_KEYS,
    NOTICE_CODES,
    NOTICE_TEXT_KEYS,
    SAVE_DISABLED_TEXT_KEYS,
    STATUS_WARNING_TEXT_KEYS,
    errorTextKey,
    folderHintTextKey,
    loadingTextKey,
    noticeTextKey,
    saveDisabledTextKey,
    statusWarningTextKey,
} from '@/resources/messages';

/** 文案表的通用校验：非空、不是直接把码当文案、同组内不重复 */
function expectTextTable(
    label: string,
    codes: readonly string[],
    table: Record<string, string>
): void {
    const keys = codes.map(code => {
        const key = table[code];
        expect(typeof key).toBe('string');
        expect(key.trim().length).toBeGreaterThan(0);
        expect(key).not.toBe(code);
        return key;
    });
    expect(`${label}:${new Set(keys).size}`).toBe(`${label}:${keys.length}`);
}

describe('P0 文案表：码 → i18n 键', () => {
    test('每个错误码都有独立中文键，不会把原始码显示给用户', () => {
        expectTextTable('error', RESOURCE_ERROR_CODES, ERROR_TEXT_KEYS);
    });

    test('每个保存禁用原因都有文案', () => {
        expectTextTable('save', SAVE_DISABLED_REASONS, SAVE_DISABLED_TEXT_KEYS);
    });

    test('目录权限提示与错误码分开，只读不算错误', () => {
        expectTextTable('folder', FOLDER_HINT_CODES, FOLDER_HINT_TEXT_KEYS);
        expect(FOLDER_HINT_TEXT_KEYS.READ_ONLY_WRITE_DENIED).toContain('只读');
    });

    test('写成功/缓存变化的提示码齐全', () => {
        expectTextTable('notice', NOTICE_CODES, NOTICE_TEXT_KEYS);
    });

    test('不影响主流程的警告码齐全', () => {
        expectTextTable('warning', STATUS_WARNING_CODES, STATUS_WARNING_TEXT_KEYS);
    });

    test('读取中状态有文案，避免状态栏空白', () => {
        expectTextTable('loading', LOADING_CODES, LOADING_TEXT_KEYS);
    });
});

describe('P0 文案表：查表函数与常量一致', () => {
    test('各查表函数返回与常量表相同的键', () => {
        expect(errorTextKey('UNSUPPORTED_BROWSER')).toBe(
            ERROR_TEXT_KEYS.UNSUPPORTED_BROWSER
        );
        expect(saveDisabledTextKey('NO_FOLDER')).toBe(
            SAVE_DISABLED_TEXT_KEYS.NO_FOLDER
        );
        expect(folderHintTextKey('FOLDER_PERMISSION_DENIED')).toBe(
            FOLDER_HINT_TEXT_KEYS.FOLDER_PERMISSION_DENIED
        );
        expect(noticeTextKey('SAVED_AS')).toBe(NOTICE_TEXT_KEYS.SAVED_AS);
        expect(statusWarningTextKey('TREE_TRUNCATED')).toBe(
            STATUS_WARNING_TEXT_KEYS.TREE_TRUNCATED
        );
        expect(loadingTextKey('REPO')).toBe(LOADING_TEXT_KEYS.REPO);
    });

    test('语义分组正确：缓存写失败既是错误码也是警告码时文案一致', () => {
        expect(STATUS_WARNING_TEXT_KEYS.CACHE_WRITE_FAILED).toBe(
            ERROR_TEXT_KEYS.CACHE_WRITE_FAILED
        );
        expect(STATUS_WARNING_TEXT_KEYS.TREE_TRUNCATED).toBe(
            ERROR_TEXT_KEYS.TREE_TRUNCATED
        );
    });
});

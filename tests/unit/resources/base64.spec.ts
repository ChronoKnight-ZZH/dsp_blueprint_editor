import { base64ToBytes, bytesToUtf8, decodeUtf8 } from '@/resources/base64';
import { ResourceError } from '@/resources/errors';

/** 固定夹具，避免测试依赖 Buffer（浏览器侧代码不存在该全局） */
const HELLO_B64 = 'aGVsbG8='; // "hello"
const CHINESE_B64 = '6JOd5Zu+'; // "蓝图"
const BOM_HI_B64 = '77u/aGk='; // "\uFEFFhi"（UTF-8 BOM + hi）

describe('base64ToBytes', () => {
    test('ASCII 解出原始字节', () => {
        expect([...base64ToBytes(HELLO_B64)]).toEqual([104, 101, 108, 108, 111]);
        expect(bytesToUtf8(base64ToBytes(HELLO_B64))).toBe('hello');
    });

    test('中文按 UTF-8 解码，不出现乱码', () => {
        expect(decodeUtf8(CHINESE_B64)).toBe('蓝图');
    });

    test('GitHub 返回的折行/空白 Base64 也能解', () => {
        const wrapped = `${HELLO_B64.slice(0, 4)}\n${HELLO_B64.slice(4)}\r\n`;
        expect(decodeUtf8(wrapped)).toBe('hello');
    });

    test('UTF-8 BOM 由 TextDecoder 去掉（lib.dom 默认 ignoreBOM = false）', () => {
        // 解码层不保留 BOM：上层仍会再做一次 replace，属于防御性冗余，不改变结果
        expect(decodeUtf8(BOM_HI_B64)).toBe('hi');
    });

    test('空串解出 0 字节，不抛错（内容为空由上层判定）', () => {
        expect(base64ToBytes('').byteLength).toBe(0);
    });
});

describe('base64ToBytes - 非法输入', () => {
    test('含非法字符抛 DECODE_FAILED', () => {
        expect.assertions(2);
        try {
            base64ToBytes('!!!not-base64!!!');
        } catch (e) {
            expect(e).toBeInstanceOf(ResourceError);
            expect((e as ResourceError).code).toBe('DECODE_FAILED');
        }
    });

    test('缺 padding 按 WHATWG forgiving-base64 补齐（浏览器与 Node 同语义）', () => {
        // atob 对缺 padding 的输入是宽容的，只有真正非法的字符才会抛错；
        // 这里锁定该行为，避免有人误以为"短一截就会失败"而加多余的长度校验
        expect(decodeUtf8('aGVsbG8')).toBe('hello');
    });
});

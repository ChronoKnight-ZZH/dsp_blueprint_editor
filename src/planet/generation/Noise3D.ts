/**
 * 有固定种子的三维 Simplex 噪声。
 *
 * 供球面高度与气候场使用：三维方向采样天然绕经度接缝连续，不依赖 Three.js，
 * 也不持有场景或纹理资源。
 */
export class Noise3D {
    private static readonly gradients: readonly (readonly [number, number, number])[] = [
        [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
        [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
        [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
    ];

    private readonly permutation: Uint8Array;

    constructor(seed: number) {
        const source = new Uint8Array(256);
        for (let i = 0; i < source.length; i++) source[i] = i;

        let state = seed >>> 0;
        const random = () => {
            state = (state + 0x6d2b79f5) >>> 0;
            let value = state;
            value = Math.imul(value ^ (value >>> 15), value | 1);
            value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
            return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
        };

        for (let i = source.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [source[i], source[j]] = [source[j], source[i]];
        }

        this.permutation = new Uint8Array(512);
        for (let i = 0; i < this.permutation.length; i++) {
            this.permutation[i] = source[i & 255];
        }
    }

    /** 在任意三维坐标采样一个稳定的 [-1, 1] 噪声值。 */
    noise(x: number, y: number, z: number): number {
        const skew = (x + y + z) / 3;
        const i = Math.floor(x + skew);
        const j = Math.floor(y + skew);
        const k = Math.floor(z + skew);
        const unskew = (i + j + k) / 6;
        const x0 = x - (i - unskew);
        const y0 = y - (j - unskew);
        const z0 = z - (k - unskew);

        let i1: number;
        let j1: number;
        let k1: number;
        let i2: number;
        let j2: number;
        let k2: number;

        if (x0 >= y0) {
            if (y0 >= z0) {
                i1 = 1; j1 = 0; k1 = 0;
                i2 = 1; j2 = 1; k2 = 0;
            } else if (x0 >= z0) {
                i1 = 1; j1 = 0; k1 = 0;
                i2 = 1; j2 = 0; k2 = 1;
            } else {
                i1 = 0; j1 = 0; k1 = 1;
                i2 = 1; j2 = 0; k2 = 1;
            }
        } else if (y0 < z0) {
            i1 = 0; j1 = 0; k1 = 1;
            i2 = 0; j2 = 1; k2 = 1;
        } else if (x0 < z0) {
            i1 = 0; j1 = 1; k1 = 0;
            i2 = 0; j2 = 1; k2 = 1;
        } else {
            i1 = 0; j1 = 1; k1 = 0;
            i2 = 1; j2 = 1; k2 = 0;
        }

        const x1 = x0 - i1 + 1 / 6;
        const y1 = y0 - j1 + 1 / 6;
        const z1 = z0 - k1 + 1 / 6;
        const x2 = x0 - i2 + 1 / 3;
        const y2 = y0 - j2 + 1 / 3;
        const z2 = z0 - k2 + 1 / 3;
        const x3 = x0 - 0.5;
        const y3 = y0 - 0.5;
        const z3 = z0 - 0.5;

        const ii = i & 255;
        const jj = j & 255;
        const kk = k & 255;
        const p = this.permutation;
        const g0 = p[ii + p[jj + p[kk]]] % 12;
        const g1 = p[ii + i1 + p[jj + j1 + p[kk + k1]]] % 12;
        const g2 = p[ii + i2 + p[jj + j2 + p[kk + k2]]] % 12;
        const g3 = p[ii + 1 + p[jj + 1 + p[kk + 1]]] % 12;

        return 32 * (
            this.corner(x0, y0, z0, g0) +
            this.corner(x1, y1, z1, g1) +
            this.corner(x2, y2, z2, g2) +
            this.corner(x3, y3, z3, g3)
        );
    }

    /** 多频叠加，用于生成大陆轮廓与较小尺度的气候变化。 */
    fbm(
        x: number,
        y: number,
        z: number,
        octaves = 4,
        persistence = 0.5,
        lacunarity = 2
    ): number {
        let value = 0;
        let amplitude = 1;
        let frequency = 1;
        let totalAmplitude = 0;

        for (let i = 0; i < octaves; i++) {
            value += this.noise(
                x * frequency,
                y * frequency,
                z * frequency
            ) * amplitude;
            totalAmplitude += amplitude;
            amplitude *= persistence;
            frequency *= lacunarity;
        }

        return totalAmplitude === 0 ? 0 : value / totalAmplitude;
    }

    private corner(x: number, y: number, z: number, gradientIndex: number): number {
        let attenuation = 0.6 - x * x - y * y - z * z;
        if (attenuation < 0) return 0;

        attenuation *= attenuation;
        const gradient = Noise3D.gradients[gradientIndex];
        return attenuation * attenuation * (
            gradient[0] * x + gradient[1] * y + gradient[2] * z
        );
    }
}

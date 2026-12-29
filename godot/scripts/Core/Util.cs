using System;

namespace Vastro;

/// Точка в координатах игры. Они те же, что в текущей версии: правые, Y вверх, метры.
public struct V3
{
    public double X, Y, Z;
    public V3(double x, double y, double z) { X = x; Y = y; Z = z; }
    public static V3 operator +(V3 a, V3 b) => new(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
    public static V3 operator -(V3 a, V3 b) => new(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
    public static V3 operator *(V3 a, double k) => new(a.X * k, a.Y * k, a.Z * k);
    public readonly double Len => Math.Sqrt(X * X + Y * Y + Z * Z);
    public readonly V3 Norm() { var l = Len; return l > 1e-9 ? this * (1 / l) : this; }
    public readonly double Dot(V3 b) => X * b.X + Y * b.Y + Z * b.Z;
    public readonly Godot.Vector3 G => new((float)X, (float)Y, (float)Z);
    public static V3 From(Godot.Vector3 v) => new(v.X, v.Y, v.Z);
}

/// Те же числа, что считает JavaScript: остров с одним номером обязан выйти одинаковым в обеих версиях игры.
public static class U
{
    public const double Tau = Math.PI * 2;
    public static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
    public static double Clamp01(double v) => Clamp(v, 0, 1);
    public static double Lerp(double a, double b, double t) => a + (b - a) * t;
    public static double Damp(double a, double b, double k, double dt) => Lerp(a, b, 1 - Math.Exp(-k * dt));
    public static double Smooth(double a, double b, double v)
    {
        var t = Clamp01((v - a) / (b - a));
        return t * t * (3 - 2 * t);
    }
    public static double Wrap(double a)
    {
        a = (a + Math.PI) % Tau;
        return a < 0 ? a + Math.PI : a - Math.PI;
    }
    public static double DampAngle(double a, double b, double k, double dt) => a + Wrap(b - a) * (1 - Math.Exp(-k * dt));
    /// Math.round из JavaScript.
    public static double Round(double v) => Math.Floor(v + 0.5);
    /// Math.hypot из V8, с той же поправкой на округление.
    public static double Hypot(double x, double y)
    {
        x = Math.Abs(x);
        y = Math.Abs(y);
        var max = Math.Max(x, y);
        if (max == 0) return 0;
        double sum = 0, comp = 0;
        Add(x / max, ref sum, ref comp);
        Add(y / max, ref sum, ref comp);
        return Math.Sqrt(sum) * max;
    }
    public static double Hypot(double x, double y, double z)
    {
        x = Math.Abs(x);
        y = Math.Abs(y);
        z = Math.Abs(z);
        var max = Math.Max(x, Math.Max(y, z));
        if (max == 0) return 0;
        double sum = 0, comp = 0;
        Add(x / max, ref sum, ref comp);
        Add(y / max, ref sum, ref comp);
        Add(z / max, ref sum, ref comp);
        return Math.Sqrt(sum) * max;
    }
    private static void Add(double n, ref double sum, ref double comp)
    {
        var summand = n * n - comp;
        var next = sum + summand;
        comp = next - sum - summand;
        sum = next;
    }
    public static double Fast(double x, double z) => Math.Sqrt(x * x + z * z);
    public static Godot.Color Rgb(int n) => new(((n >> 16) & 255) / 255f, ((n >> 8) & 255) / 255f, (n & 255) / 255f);
    /// Цвет для собственных шейдеров: three.js переводит цвета в линейные сам, здесь это делаем мы.
    public static Godot.Color Lin(int n) => Rgb(n).SrgbToLinear();
}

public sealed class Rng(uint seed)
{
    private uint s = seed;
    public double Next()
    {
        s += 0x6d2b79f5;
        var t = s;
        t = (t ^ (t >> 15)) * (t | 1);
        t ^= t + (t ^ (t >> 7)) * (t | 61);
        return (t ^ (t >> 14)) / 4294967296.0;
    }
    public double Range(double a, double b) => a + (b - a) * Next();
    public int Int(int n) => (int)Math.Floor(Next() * n);
}

/// Шум значений в [-1, 1].
public sealed class Noise(int seed)
{
    private double Hash(int x, int y)
    {
        unchecked
        {
            var h = (x * 374761393) ^ (y * 668265263) ^ seed;
            h = (h ^ (int)((uint)h >> 13)) * 1274126177;
            return (uint)(h ^ (int)((uint)h >> 16)) / 2147483648.0 - 1;
        }
    }
    public double At(double x, double y)
    {
        var fxi = Math.Floor(x);
        var fyi = Math.Floor(y);
        var fx = x - fxi;
        var fy = y - fyi;
        int xi = (int)fxi, yi = (int)fyi;
        var u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
        var v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
        return U.Lerp(U.Lerp(Hash(xi, yi), Hash(xi + 1, yi), u), U.Lerp(Hash(xi, yi + 1), Hash(xi + 1, yi + 1), u), v);
    }
    public double Fbm(double x, double y, int oct = 4)
    {
        double sum = 0, amp = 0.5;
        for (var i = 0; i < oct; i++)
        {
            sum += At(x, y) * amp;
            x = x * 2.03 + 17.1;
            y = y * 2.03 - 9.7;
            amp *= 0.5;
        }
        return sum;
    }
}

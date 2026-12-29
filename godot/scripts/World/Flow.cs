using System;

namespace Vastro;

/// Расстояния пешком от одной точки до всего острова: перенос src/game/world/flow.ts.
public sealed class Flow
{
    [ThreadStatic] private static int[]? queue;
    public readonly int From;
    private readonly int grid;
    private readonly ushort[] steps;

    public Flow(float[] heights, double x, double z, double reach = double.PositiveInfinity)
    {
        grid = (int)U.Round(Math.Sqrt(heights.Length));
        steps = new ushort[heights.Length];
        From = At(grid, x, z);
        Run(heights, reach);
    }

    /// Тот же поиск в уже занятой памяти: погоня считает его часто, и мусора от неё быть не должно.
    public Flow(float[] heights, ushort[] buffer, double x, double z, double reach)
    {
        grid = (int)U.Round(Math.Sqrt(heights.Length));
        steps = buffer;
        Array.Clear(steps);
        From = At(grid, x, z);
        Run(heights, reach);
    }

    private void Run(float[] heights, double reach)
    {
        if (queue == null || queue.Length < heights.Length) queue = new int[heights.Length];
        var q0 = queue;
        var last = Math.Min(65000, reach / Lands.Cell);
        var climb = Lands.Cell * Lands.Climb;
        var tail = 1;
        q0[0] = From;
        steps[From] = 1;
        for (var head = 0; head < tail; head++)
        {
            var q = q0[head];
            var n = steps[q] + 1;
            if (n > last) break;
            double h = heights[q];
            var col = q % grid;
            for (var k = 0; k < 4; k++)
            {
                var r = k == 0 ? (col < grid - 1 ? q + 1 : -1) : k == 1 ? (col > 0 ? q - 1 : -1) : k == 2 ? q + grid : q - grid;
                if (r < 0 || r >= steps.Length || steps[r] != 0) continue;
                double g = heights[r];
                if (g < -3 || g - h > climb || h - g > climb) continue;
                steps[r] = (ushort)n;
                q0[tail++] = r;
            }
        }
    }

    public static int At(int grid, double x, double z)
    {
        var half = Lands.HalfOf(grid);
        int Cell(double v) => (int)Math.Min(grid - 1, Math.Max(0, U.Round((v + half) / Lands.Cell)));
        return Cell(z) * grid + Cell(x);
    }

    public double Far(double x, double z)
    {
        var s = steps[At(grid, x, z)];
        return s != 0 ? (s - 1) * Lands.Cell : double.PositiveInfinity;
    }

    private int Step(int k) => k >= 0 && k < steps.Length ? steps[k] : 0;

    public (double X, double Z)? Next(World world, double x, double z)
    {
        var half = Lands.HalfOf(grid);
        Span<int> sides = [1, -1, grid, -grid];
        Span<int> all = [1, -1, grid, -grid, grid + 1, grid - 1, 1 - grid, -1 - grid];
        var at = At(grid, x, z);
        foreach (var d in all) if (Step(at) == 0 && Step(at + d) != 0) at += d;
        if (Step(at) == 0) return null;
        (double X, double Z)? goal = null;
        for (var i = 0; i < 12 && steps[at] > 1; i++)
        {
            var best = at;
            foreach (var d in sides) if (Step(at + d) != 0 && Step(at + d) < Step(best)) best = at + d;
            if (best == at) break;
            at = best;
            var p = (X: at % grid * Lands.Cell - half, Z: at / grid * Lands.Cell - half);
            if (goal != null && !world.Open(x, z, p.X, p.Z)) break;
            goal = p;
        }
        return goal;
    }
}

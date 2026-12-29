using System;
using System.Collections.Generic;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Враги рисуются пачками, а живость даёт поза: перенос actors.ts.
public partial class Foes : Node3D
{
    private sealed class Pack { public MultiMesh Mesh = null!; public int N; public readonly float[] Data = new float[40 * 20]; }
    private readonly Dictionary<string, Pack> packs = [];

    public Foes(Biome b)
    {
        foreach (var type in new[] { "shade", "moth", "crab", "jelly", "mothqueen" })
        {
            var (mesh, _) = Assets.Model(type);
            var box = mesh.GetAabb();
            var boss = type == "mothqueen";
            var mat = Assets.Styled("foe", type, b, boss ? 1.6f : 1.9f, 0.9f, 0.35f, false);
            if (type is "moth" or "mothqueen") mat.SetShaderParameter("flap", box.Size.X / 2);
            if (type is "shade") mat.SetShaderParameter("legs", box.Size.Y * 0.45f);
            if (type is "crab") mat.SetShaderParameter("legs", box.Size.Y * 0.42f);
            var mm = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, UseColors = true, UseCustomData = true, Mesh = mesh, InstanceCount = 40, VisibleInstanceCount = 0, CustomAabb = new Aabb(Vector3.One * -2000, Vector3.One * 4000) };
            AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = mat });
            packs[type] = new Pack { Mesh = mm };
        }
    }

    public void Frame(List<Foe> list, double alpha, double dt)
    {
        foreach (var p in packs.Values) p.N = 0;
        foreach (var e in list)
        {
            if (!packs.TryGetValue(e.Type, out var pack) || pack.N >= 40) continue;
            e.Age += dt;
            if (e.Seen != e.State) { e.Seen = e.State; e.StateT = 0; }
            e.StateT += dt;
            e.Flash = Math.Max(0, e.Flash - dt * 7);
            e.Moving = Damp(e.Moving, e.State is Es.Move or Es.Roll && Fast(e.V.X, e.V.Z) > 0.8 ? 1 : 0, 9, dt);
            var born = e.State == Es.Spawn ? Clamp01(e.StateT / (e.Def.Boss ? 2.4 : 0.6)) : 1;
            var grow = 1 - Math.Pow(1 - born, 3);
            var p = e.Prev + (e.P - e.Prev) * alpha;
            var yaw = e.PrevYaw + Wrap(e.Yaw - e.PrevYaw) * alpha;
            double y = p.Y, pitch = 0, roll = 0, sx = 1, sy = 1, t = e.Age + e.Id * 0.7, m = e.Moving, st = e.StateT;
            switch (e.Type)
            {
                case "shade":
                    if (e.State == Es.Wind) { sy = 1 - 0.32 * Clamp01(st * 5); sx = 1.16; pitch = 0.2; }
                    else if (e.State == Es.Leap) { pitch = Lerp(-0.55, 0.5, Clamp01(st * 1.9)); sy = 1.12; }
                    else
                    {
                        var b = Math.Sin(t * 19);
                        y += Math.Abs(b) * 0.16 * m;
                        pitch = b * 0.13 * m;
                        sy = 1 + 0.05 * Math.Sin(t * 3);
                    }
                    break;
                case "moth":
                    pitch = e.State == Es.Leap ? 0.7 : e.State == Es.Wind ? -0.6 : 0.15 + 0.3 * m;
                    roll = Math.Sin(t * 2.3) * 0.18;
                    break;
                case "mothqueen":
                    pitch = e.State == Es.Leap ? 0.35 : e.State == Es.Wind ? -0.45 : e.State == Es.Roar ? -0.3 : 0.08;
                    roll = Math.Sin(t * 1.1) * 0.08;
                    break;
                case "crab":
                    if (e.State == Es.Wind) { pitch = -0.16; sy = 0.9; roll = Math.Sin(st * 55) * 0.05; }
                    else if (e.State == Es.Roll) { pitch = 0.24; y += Math.Abs(Math.Sin(t * 26)) * 0.1; }
                    else if (e.State == Es.Stun) { pitch = -0.32; roll = Math.Sin(t * 7) * 0.14; }
                    else if (e.State == Es.Attack) pitch = Lerp(-0.4, 0.3, Clamp01((st - 0.3) * 6));
                    else { y += Math.Abs(Math.Sin(t * 11)) * 0.07 * m; roll = Math.Sin(t * 11) * 0.07 * m; }
                    break;
                case "jelly":
                    var w = Math.Sin(t * 2.6);
                    sy = 1 + 0.13 * w;
                    sx = 1 - 0.09 * w;
                    roll = Math.Sin(t * 0.9) * 0.12;
                    if (e.State == Es.Cast) e.Flash = Math.Max(e.Flash, 0.55 * Clamp01(st * 1.6));
                    break;
            }
            // Попадание вминает тело на миг.
            sy *= 1 - 0.1 * Math.Min(1, e.Flash);
            sx *= 1 + 0.07 * Math.Min(1, e.Flash);
            var s = e.Scale * Math.Max(grow, 0.02);
            var basis = Basis.FromEuler(new((float)pitch, (float)yaw, (float)roll)) * Basis.FromScale(new((float)(sx * s), (float)(sy * s), (float)(sx * s)));
            var o = pack.N++ * 20;
            var d = pack.Data;
            d[o] = basis.X.X; d[o + 1] = basis.Y.X; d[o + 2] = basis.Z.X; d[o + 3] = (float)p.X;
            d[o + 4] = basis.X.Y; d[o + 5] = basis.Y.Y; d[o + 6] = basis.Z.Y; d[o + 7] = (float)y;
            d[o + 8] = basis.X.Z; d[o + 9] = basis.Y.Z; d[o + 10] = basis.Z.Z; d[o + 11] = (float)p.Z;
            d[o + 12] = d[o + 13] = d[o + 14] = 1;
            d[o + 15] = (float)m;
            d[o + 16] = (float)e.Flash; d[o + 17] = 0; d[o + 18] = (e.Burn > 0 ? 1 : 0) + (e.Elite ? 0.5f : 0); d[o + 19] = e.Id * 0.37f % 1;
        }
        foreach (var p in packs.Values)
        {
            p.Mesh.VisibleInstanceCount = p.N;
            if (p.N > 0) RenderingServer.MultimeshSetBuffer(p.Mesh.GetRid(), p.Data);
        }
    }
}

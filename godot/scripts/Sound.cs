using System;
using System.Collections.Generic;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Звук: заранее созданные голоса, музыка перетекает из тихой в боевую.
public partial class Sound : Node
{
    private sealed record Info(double Gain);
    private static readonly Dictionary<string, AudioStream> files = [];
    private static Dictionary<string, Info> info = [];
    private readonly AudioStreamPlayer[] near = new AudioStreamPlayer[20];
    private readonly AudioStreamPlayer3D[] far = new AudioStreamPlayer3D[24];
    private readonly Dictionary<string, (AudioStreamPlayer P, double Want, double Now)> loops = [];
    private readonly Dictionary<string, double> last = [];
    private int a, b;
    private double time;
    private static readonly Random R = Random.Shared;

    public static void Load()
    {
        info = Db.Read<Dictionary<string, Info>>("audio");
        foreach (var name in info.Keys) files[name] = GD.Load<AudioStream>($"res://assets/audio/{name}.mp3");
    }
    public override void _Ready()
    {
        for (var i = 0; i < near.Length; i++) AddChild(near[i] = new AudioStreamPlayer());
        for (var i = 0; i < far.Length; i++) AddChild(far[i] = new AudioStreamPlayer3D { UnitSize = 9, MaxDistance = 90, AttenuationFilterCutoffHz = 9000 });
    }
    public void Play(string name, double vol = 1, double rate = 1, double vary = 0.05, V3? at = null, double gap = 0)
    {
        if (!files.TryGetValue(name, out var s)) return;
        if (gap > 0 && last.TryGetValue(name, out var was) && time - was < gap) return;
        last[name] = time;
        var db = Mathf.LinearToDb((float)(vol * info[name].Gain * 0.85));
        var pitch = (float)(rate * (1 + (R.NextDouble() * 2 - 1) * vary));
        if (at is { } p)
        {
            var v = far[b++ % far.Length];
            v.Stream = s;
            v.Position = p.G;
            v.VolumeDb = db;
            v.PitchScale = pitch;
            v.Play();
            return;
        }
        var q = near[a++ % near.Length];
        q.Stream = s;
        q.VolumeDb = db;
        q.PitchScale = pitch;
        q.Play();
    }
    public void Shot(string id, double kick)
    {
        var weight = Math.Min(1, kick * 0.8);
        Play($"shot_{id}", kick < 0.3 ? 0.7 : 0.95);
        if (weight > 0.25) Play("shot_sub", 0.8 * weight, 1.25 - 0.4 * weight);
        Play("shot_tail", 0.16 + 0.4 * weight, 1, 0.1, null, 0.16);
    }
    public void Loop(string name, double vol)
    {
        if (!loops.TryGetValue(name, out var l))
        {
            if (vol <= 0 || !files.TryGetValue(name, out var s)) return;
            if (s is AudioStreamMP3 m) m.Loop = true;
            var p = new AudioStreamPlayer { Stream = s, VolumeDb = -80 };
            AddChild(p);
            p.Play();
            l = (p, 0, 0);
        }
        loops[name] = (l.P, vol, l.Now);
    }
    public override void _Process(double dt)
    {
        time += dt;
        foreach (var (k, l) in loops)
        {
            var now = Damp(l.Now, l.Want, 1.6, dt);
            l.P.VolumeDb = Mathf.LinearToDb((float)Math.Max(now * info[k].Gain, 1e-5));
            loops[k] = (l.P, l.Want, now);
        }
    }
}

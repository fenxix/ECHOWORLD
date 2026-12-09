// Quadric edge-collapse simplification for a closed manifold mesh with per-corner UVs.
// - collapses are "endpoint" collapses (a -> b), so no new vertices, positions/UV stay exactly on the original
// - UV seams are kept by penalty quadrics and by strict corner-attribute bookkeeping (no cracks: geometry is welded)
// - rejects collapses that flip faces, flip UV triangles, break the link condition, or make slivers
#include <bits/stdc++.h>
using namespace std;

struct V3 { double x, y, z; };
static inline V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V3 operator*(V3 a, double s) { return {a.x * s, a.y * s, a.z * s}; }
static inline double dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V3 cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline double len(V3 a) { return sqrt(dot(a, a)); }

struct Face { int v[3]; float uv[3][2]; bool alive; };
struct Vert { V3 p; double q[10]; vector<int> f; int ver = 0; bool alive = true; };

static vector<Face> F;
static vector<Vert> V;

static const float UV_EPS = 1e-6f;
static inline bool uvEq(const float* a, const float* b) { return fabsf(a[0] - b[0]) < UV_EPS && fabsf(a[1] - b[1]) < UV_EPS; }

static inline int cornerOf(const Face& f, int v) { return f.v[0] == v ? 0 : (f.v[1] == v ? 1 : 2); }
static inline bool hasV(const Face& f, int v) { return f.v[0] == v || f.v[1] == v || f.v[2] == v; }

static void addPlane(double* q, V3 n, double d, double w) {
    q[0] += w * n.x * n.x; q[1] += w * n.x * n.y; q[2] += w * n.x * n.z; q[3] += w * n.x * d;
    q[4] += w * n.y * n.y; q[5] += w * n.y * n.z; q[6] += w * n.y * d;
    q[7] += w * n.z * n.z; q[8] += w * n.z * d; q[9] += w * d * d;
}
static double evalQ(const double* q, V3 p) {
    return q[0] * p.x * p.x + 2 * q[1] * p.x * p.y + 2 * q[2] * p.x * p.z + 2 * q[3] * p.x +
           q[4] * p.y * p.y + 2 * q[5] * p.y * p.z + 2 * q[6] * p.y +
           q[7] * p.z * p.z + 2 * q[8] * p.z + q[9];
}

struct Entry { double cost; int a, b, va, vb; bool operator<(const Entry& o) const { return cost > o.cost; } };
static priority_queue<Entry> heap;
static double MU = 0.002;

static double edgeCost(int a, int b) {
    double q[10];
    for (int i = 0; i < 10; i++) q[i] = V[a].q[i] + V[b].q[i];
    double e = evalQ(q, V[b].p);
    if (e < 0) e = 0;
    double l = len(V[a].p - V[b].p);
    return e + MU * l * l * l * l;
}
static void pushEdge(int a, int b) {
    heap.push({edgeCost(a, b), a, b, V[a].ver, V[b].ver});
}

static void neighbors(int v, vector<int>& out) {
    out.clear();
    for (int fi : V[v].f) {
        const Face& f = F[fi];
        for (int k = 0; k < 3; k++) if (f.v[k] != v) out.push_back(f.v[k]);
    }
    sort(out.begin(), out.end());
    out.erase(unique(out.begin(), out.end()), out.end());
}

static double triQuality(V3 a, V3 b, V3 c) {
    double A = len(cross(b - a, c - a)) * 0.5;
    double s = dot(b - a, b - a) + dot(c - b, c - b) + dot(a - c, a - c);
    return s > 0 ? 4.0 * sqrt(3.0) * A / s : 0;
}
static double uvArea2(const float* a, const float* b, const float* c) {
    return (double)(b[0] - a[0]) * (c[1] - a[1]) - (double)(b[1] - a[1]) * (c[0] - a[0]);
}

static long statReject[8];

// Validates and (if ok) performs collapse a -> b. Returns true if performed.
static bool tryCollapse(int a, int b, vector<int>& touched) {
    if (!V[a].alive || !V[b].alive || a == b) return false;
    // shared faces
    int sf[8]; int ns = 0;
    for (int fi : V[a].f) if (hasV(F[fi], b)) { if (ns < 8) sf[ns] = fi; ns++; }
    if (ns != 2) { statReject[0]++; return false; }
    int f1 = sf[0], f2 = sf[1];
    int x = -1, y = -1;
    for (int k = 0; k < 3; k++) { int v = F[f1].v[k]; if (v != a && v != b) x = v; }
    for (int k = 0; k < 3; k++) { int v = F[f2].v[k]; if (v != a && v != b) y = v; }
    if (x == y) { statReject[1]++; return false; }
    // link condition
    static vector<int> na, nb;
    neighbors(a, na); neighbors(b, nb);
    int common = 0;
    {
        size_t i = 0, j = 0;
        while (i < na.size() && j < nb.size()) {
            if (na[i] == nb[j]) { common++; i++; j++; }
            else if (na[i] < nb[j]) i++; else j++;
        }
    }
    if (common != 2) { statReject[1]++; return false; }

    // UV bookkeeping
    const Face& F1 = F[f1]; const Face& F2 = F[f2];
    const float* UVa1 = F1.uv[cornerOf(F1, a)]; const float* UVa2 = F2.uv[cornerOf(F2, a)];
    const float* UVb1 = F1.uv[cornerOf(F1, b)]; const float* UVb2 = F2.uv[cornerOf(F2, b)];
    bool aSeamed = !uvEq(UVa1, UVa2);
    bool bSplit = !uvEq(UVb1, UVb2);
    if (!aSeamed && bSplit) { statReject[2]++; return false; }   // seam terminates at a: ambiguous
    // classify corners of a
    struct Mod { int fi; float nuv[2]; };
    static vector<Mod> mods; mods.clear();
    int seamAtA = 0; // number of distinct sectors
    for (int fi : V[a].f) {
        if (fi == f1 || fi == f2) continue;
        const Face& g = F[fi];
        const float* ua = g.uv[cornerOf(g, a)];
        Mod m; m.fi = fi;
        if (uvEq(ua, UVa1)) { m.nuv[0] = UVb1[0]; m.nuv[1] = UVb1[1]; }
        else if (aSeamed && uvEq(ua, UVa2)) { m.nuv[0] = UVb2[0]; m.nuv[1] = UVb2[1]; }
        else { statReject[2]++; return false; }
        mods.push_back(m);
    }
    (void)seamAtA;
    // A seam vertex a (aSeamed) may only slide along its seam: edge ab must itself be the seam edge
    // (aSeamed implies the edge is seam because UVa differs across it), and b must be on the same seam.
    if (aSeamed) {
        // count seam edges at a: must be exactly 2 (a simple seam chain). Count neighbors n where edge (a,n) is seam.
        int seamEdges = 0;
        for (int n : na) {
            int cnt = 0; int fs[2] = {-1, -1};
            for (int fi : V[a].f) if (hasV(F[fi], n)) { if (cnt < 2) fs[cnt] = fi; cnt++; }
            if (cnt != 2) continue;
            const Face& g1 = F[fs[0]]; const Face& g2 = F[fs[1]];
            bool s = !uvEq(g1.uv[cornerOf(g1, a)], g2.uv[cornerOf(g2, a)]) || !uvEq(g1.uv[cornerOf(g1, n)], g2.uv[cornerOf(g2, n)]);
            if (s) seamEdges++;
        }
        if (seamEdges != 2) { statReject[2]++; return false; }
    }

    // geometry + UV checks on every modified face
    V3 pb = V[b].p;
    for (const Mod& m : mods) {
        const Face& g = F[m.fi];
        int ca = cornerOf(g, a);
        V3 p[3] = {V[g.v[0]].p, V[g.v[1]].p, V[g.v[2]].p};
        V3 q[3] = {p[0], p[1], p[2]}; q[ca] = pb;
        V3 n0 = cross(p[1] - p[0], p[2] - p[0]);
        V3 n1 = cross(q[1] - q[0], q[2] - q[0]);
        double l0 = len(n0), l1 = len(n1);
        if (l1 < 1e-14) { statReject[3]++; return false; }
        if (dot(n0, n1) < 0.2 * l0 * l1) { statReject[3]++; return false; }
        double q0 = triQuality(p[0], p[1], p[2]), q1 = triQuality(q[0], q[1], q[2]);
        if (q1 < 0.06 && q1 < 0.7 * q0) { statReject[4]++; return false; }
        float nu[3][2];
        for (int k = 0; k < 3; k++) { nu[k][0] = g.uv[k][0]; nu[k][1] = g.uv[k][1]; }
        nu[ca][0] = m.nuv[0]; nu[ca][1] = m.nuv[1];
        double u0 = uvArea2(g.uv[0], g.uv[1], g.uv[2]);
        double u1 = uvArea2(nu[0], nu[1], nu[2]);
        if (fabs(u0) > 1e-12) {
            if (u0 * u1 <= 0) { statReject[5]++; return false; }
            if (fabs(u1) < 0.05 * fabs(u0)) { statReject[5]++; return false; }
        }
    }

    // ---- apply ----
    F[f1].alive = false; F[f2].alive = false;
    auto removeFace = [&](int v, int fi) {
        auto& fl = V[v].f;
        fl.erase(remove(fl.begin(), fl.end(), fi), fl.end());
    };
    removeFace(b, f1); removeFace(b, f2); removeFace(x, f1); removeFace(y, f2);
    for (const Mod& m : mods) {
        Face& g = F[m.fi];
        int ca = cornerOf(g, a);
        g.v[ca] = b;
        g.uv[ca][0] = m.nuv[0]; g.uv[ca][1] = m.nuv[1];
        V[b].f.push_back(m.fi);
    }
    V[a].alive = false; V[a].f.clear();
    for (int i = 0; i < 10; i++) V[b].q[i] += V[a].q[i];
    V[b].ver++;
    touched.clear();
    neighbors(b, touched);
    return true;
}

int main(int argc, char** argv) {
    if (argc < 5) { fprintf(stderr, "usage: simplify in.bin out.bin targetFaces seamW [mu]\n"); return 1; }
    int target = atoi(argv[3]);
    double seamW = atof(argv[4]);
    if (argc > 5) MU = atof(argv[5]);
    FILE* fp = fopen(argv[1], "rb");
    int nv, nf;
    fread(&nv, 4, 1, fp); fread(&nf, 4, 1, fp);
    V.resize(nv); F.resize(nf);
    vector<double> P(nv * 3);
    fread(P.data(), 8, nv * 3, fp);
    vector<int> idx(nf * 3);
    fread(idx.data(), 4, nf * 3, fp);
    vector<float> uv(nf * 6);
    fread(uv.data(), 4, nf * 6, fp);
    fclose(fp);
    for (int i = 0; i < nv; i++) { V[i].p = {P[i * 3], P[i * 3 + 1], P[i * 3 + 2]}; memset(V[i].q, 0, sizeof(V[i].q)); }
    for (int i = 0; i < nf; i++) {
        for (int k = 0; k < 3; k++) { F[i].v[k] = idx[i * 3 + k]; F[i].uv[k][0] = uv[i * 6 + k * 2]; F[i].uv[k][1] = uv[i * 6 + k * 2 + 1]; }
        F[i].alive = true;
        for (int k = 0; k < 3; k++) V[F[i].v[k]].f.push_back(i);
    }
    // face quadrics
    for (int i = 0; i < nf; i++) {
        V3 p0 = V[F[i].v[0]].p, p1 = V[F[i].v[1]].p, p2 = V[F[i].v[2]].p;
        V3 n = cross(p1 - p0, p2 - p0);
        double l = len(n); if (l < 1e-18) continue;
        double area = l * 0.5; n = n * (1.0 / l);
        double d = -dot(n, p0);
        for (int k = 0; k < 3; k++) addPlane(V[F[i].v[k]].q, n, d, area);
    }
    // seam penalty quadrics
    long seamEdges = 0;
    for (int a = 0; a < nv; a++) {
        for (int fi : V[a].f) {
            const Face& f = F[fi];
            int ca = cornerOf(f, a);
            int bcorner = (ca + 1) % 3; int b = f.v[bcorner];       // directed edge a->b in this face
            if (b < a) continue;                                      // visit each edge once
            int other = -1;
            for (int fj : V[a].f) if (fj != fi && hasV(F[fj], b)) { other = fj; break; }
            if (other < 0) continue;
            const Face& g = F[other];
            bool seam = !uvEq(f.uv[ca], g.uv[cornerOf(g, a)]) || !uvEq(f.uv[bcorner], g.uv[cornerOf(g, b)]);
            if (!seam) continue;
            seamEdges++;
            V3 e = V[b].p - V[a].p; double el = len(e);
            for (int side = 0; side < 2; side++) {
                const Face& h = side ? g : f;
                V3 n = cross(V[h.v[1]].p - V[h.v[0]].p, V[h.v[2]].p - V[h.v[0]].p);
                double nl = len(n); if (nl < 1e-18) continue; n = n * (1.0 / nl);
                V3 m = cross(e, n); double ml = len(m); if (ml < 1e-18) continue; m = m * (1.0 / ml);
                double d = -dot(m, V[a].p);
                double w = seamW * el * el;
                addPlane(V[a].q, m, d, w); addPlane(V[b].q, m, d, w);
            }
        }
    }
    fprintf(stderr, "faces %d verts %d seam edges %ld\n", nf, nv, seamEdges);
    // initial heap
    for (int a = 0; a < nv; a++) {
        static vector<int> nb; neighbors(a, nb);
        for (int b : nb) pushEdge(a, b);          // directed a->b for all pairs (both directions get pushed)
    }
    int alive = nf;
    vector<int> touched;
    long pops = 0;
    while (alive > target && !heap.empty()) {
        Entry e = heap.top(); heap.pop(); pops++;
        if (!V[e.a].alive || !V[e.b].alive || V[e.a].ver != e.va || V[e.b].ver != e.vb) continue;
        if (tryCollapse(e.a, e.b, touched)) {
            alive -= 2;
            for (int n : touched) { pushEdge(e.b, n); pushEdge(n, e.b); }
            if ((alive & 0x3fff) == 0) fprintf(stderr, "alive %d heap %zu\n", alive, heap.size());
        }
    }
    fprintf(stderr, "done alive=%d pops=%ld rejects: edge %ld link %ld uvclass %ld flip %ld sliver %ld uvflip %ld\n",
            alive, pops, statReject[0], statReject[1], statReject[2], statReject[3], statReject[4], statReject[5]);
    // output
    vector<int> remap(nv, -1); int cnt = 0;
    vector<int> outF; vector<float> outUV;
    for (int i = 0; i < nf; i++) if (F[i].alive) {
        for (int k = 0; k < 3; k++) {
            int v = F[i].v[k];
            if (remap[v] < 0) remap[v] = cnt++;
            outF.push_back(v);                                       // original welded id; remapped in python
            outUV.push_back(F[i].uv[k][0]); outUV.push_back(F[i].uv[k][1]);
        }
    }
    FILE* fo = fopen(argv[2], "wb");
    int nOut = (int)outF.size() / 3;
    fwrite(&nOut, 4, 1, fo);
    fwrite(outF.data(), 4, outF.size(), fo);
    fwrite(outUV.data(), 4, outUV.size(), fo);
    fclose(fo);
    fprintf(stderr, "wrote %d faces, %d verts\n", nOut, cnt);
    return 0;
}

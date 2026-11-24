// SPDX-License-Identifier: GPL-3.0-or-later
// ScrapDeck.dll : ajoute des commandes de chat à Scrap Mechanic sans modifier les fichiers du jeu.
// Chargé par SM Mod Loader (dossier DLLModules), uniquement chez l'hôte.
//
// Principe :
//  1. On remplace, dans la table d'imports de ScrapMechanic.exe, les fonctions lua_pcall et lua_call
//     de lua51.dll par les nôtres (on rappelle toujours les vraies juste après).
//  2. À chaque appel, on regarde quelle fonction Lua le jeu s'apprête à lancer. Quand c'est
//     SurvivalGame.client_onCreate (ou client_onUpdate en secours), on charge nos fichiers Lua
//     (DLLModules/ScrapDeck/*.lua) dans le même environnement que SurvivalGame.lua.
//  3. Ensuite tout se passe en Lua : nos scripts ajoutent leurs commandes au chat.
//  4. Dès que c'est installé, on remet la table d'imports comme avant (le Toolkit refuse de se
//     connecter si elle est modifiée). Quand la partie se ferme (le Lua ne passe plus nous voir
//     depuis 3 s, ou il nous prévient), on se rebranche pour se réinstaller dans la partie suivante.
//     Modes reconnus : Survie (SurvivalGame), Créatif (CreativeGame et ses variantes), Défis (ChallengeGame).
//  5. (ScrapDeck) La DLL écoute aussi sur 127.0.0.1 (port NET_PORT) : une application extérieure
//     peut envoyer des ordres, une ligne de texte par ordre. Le Lua vient les chercher à chaque
//     tick du jeu (SD_NATIVE_POLL) et renvoie le résultat (SD_NATIVE_REPLY).

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <cstdio>
#include <cstdarg>
#include <cstring>
#include <cstdlib>
#include <cstdint>
#include <cmath>
#include <cctype>
#include <string>
#include <vector>
#include <algorithm>
#include <unordered_set>
#include <deque>
#include <map>

// ---------------------------------------------------------------------------
// API Lua (LuaJIT, compatible 5.1) : on récupère les fonctions dans lua51.dll
// ---------------------------------------------------------------------------
struct lua_State;
typedef int (*lua_CFunction)(lua_State*);

#define LUA_TNIL 0
#define LUA_TTABLE 5
#define LUA_TFUNCTION 6

typedef int (*fn_lua_pcall)(lua_State*, int, int, int);
typedef void (*fn_lua_call)(lua_State*, int, int);
typedef int (*fn_lua_gettop)(lua_State*);
typedef void (*fn_lua_settop)(lua_State*, int);
typedef int (*fn_lua_type)(lua_State*, int);
typedef const void* (*fn_lua_topointer)(lua_State*, int);
typedef void (*fn_lua_pushvalue)(lua_State*, int);
typedef void (*fn_lua_pushcclosure)(lua_State*, lua_CFunction, int);
typedef void (*fn_lua_getfenv)(lua_State*, int);
typedef int (*fn_lua_setfenv)(lua_State*, int);
typedef void (*fn_lua_getfield)(lua_State*, int, const char*);
typedef void (*fn_lua_setfield)(lua_State*, int, const char*);
typedef int (*fn_lua_rawequal)(lua_State*, int, int);
typedef const char* (*fn_lua_tolstring)(lua_State*, int, size_t*);
typedef void (*fn_lua_pushstring)(lua_State*, const char*);
typedef void (*fn_lua_pushnumber)(lua_State*, double);
typedef void (*fn_lua_pushboolean)(lua_State*, int);
typedef int (*fn_lua_toboolean)(lua_State*, int);
typedef double (*fn_lua_tonumber)(lua_State*, int);
typedef int (*fn_lua_checkstack)(lua_State*, int);
typedef int (*fn_luaL_loadbufferx)(lua_State*, const char*, size_t, const char*, const char*);

static struct {
    fn_lua_pcall pcall;          // vraie fonction (avant notre remplacement)
    fn_lua_call call;            // vraie fonction (avant notre remplacement)
    fn_lua_gettop gettop;
    fn_lua_settop settop;
    fn_lua_type type;
    fn_lua_topointer topointer;
    fn_lua_pushvalue pushvalue;
    fn_lua_pushcclosure pushcclosure;
    fn_lua_getfenv getfenv;
    fn_lua_setfenv setfenv;
    fn_lua_getfield getfield;
    fn_lua_setfield setfield;
    fn_lua_rawequal rawequal;
    fn_lua_tolstring tolstring;
    fn_lua_pushstring pushstring;
    fn_lua_pushnumber pushnumber;
    fn_lua_pushboolean pushboolean;
    fn_lua_toboolean toboolean;
    fn_lua_tonumber tonumber;
    fn_lua_checkstack checkstack;
    fn_luaL_loadbufferx loadbufferx;
} lua;

// ---------------------------------------------------------------------------
// Journal : DLLModules/ScrapDeck.log
// ---------------------------------------------------------------------------
static std::wstring g_dir;            // dossier de la DLL (DLLModules)
static FILE* g_log = nullptr;
static SRWLOCK g_logLock = SRWLOCK_INIT;

static void Log(const char* fmt, ...) {
    if (!g_log) return;
    AcquireSRWLockExclusive(&g_logLock);
    SYSTEMTIME t;
    GetLocalTime(&t);
    fprintf(g_log, "[%02d:%02d:%02d] ", t.wHour, t.wMinute, t.wSecond);
    va_list ap;
    va_start(ap, fmt);
    vfprintf(g_log, fmt, ap);
    va_end(ap);
    fputc('\n', g_log);
    fflush(g_log);
    ReleaseSRWLockExclusive(&g_logLock);
}

static std::string ToUtf8(const std::wstring& w) {
    if (w.empty()) return std::string();
    int n = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    std::string s(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), &s[0], n, nullptr, nullptr);
    return s;
}

// ---------------------------------------------------------------------------
// Branchement / débranchement dans la table d'imports
// ---------------------------------------------------------------------------
static ULONG_PTR* g_slotPcall = nullptr;   // case de lua_pcall dans la table d'imports
static ULONG_PTR* g_slotCall = nullptr;    // case de lua_call dans la table d'imports
static int HookPcall(lua_State* L, int nargs, int nresults, int errfunc);
static void HookCall(lua_State* L, int nargs, int nresults);
static volatile LONG g_hooked = 0;

static void WriteSlot(ULONG_PTR* slot, ULONG_PTR value) {
    if (!slot) return;
    DWORD old;
    if (!VirtualProtect(slot, sizeof(ULONG_PTR), PAGE_READWRITE, &old)) return;
    InterlockedExchange64((volatile LONG64*)slot, (LONG64)value);
    VirtualProtect(slot, sizeof(ULONG_PTR), old, &old);
}

static void SetHooks(bool on) {
    WriteSlot(g_slotPcall, on ? (ULONG_PTR)HookPcall : (ULONG_PTR)lua.pcall);
    WriteSlot(g_slotCall, on ? (ULONG_PTR)HookCall : (ULONG_PTR)lua.call);
    InterlockedExchange(&g_hooked, on ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Fonctions natives données au Lua
// ---------------------------------------------------------------------------
static int L_NativeLog(lua_State* L) {
    size_t n = 0;
    const char* s = lua.tolstring(L, 1, &n);
    if (s) Log("lua: %.*s", (int)n, s);
    return 0;
}

static int L_NativeClock(lua_State* L) {
    static LARGE_INTEGER freq = {};
    if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    lua.pushnumber(L, (double)now.QuadPart / (double)freq.QuadPart);
    return 1;
}

// ---------------------------------------------------------------------------
// Réseau local (ScrapDeck) : l'application parle à la DLL par 127.0.0.1
//
// Protocole : du texte, une ligne par message.
//   application -> DLL :  <id> <commande> [arguments...]      ex.  7 ragdoll
//   DLL -> application :  <id> ok <texte>   ou   <id> err <texte>
// "ping" et "hotkeys" sont traités directement par la DLL (marchent même dans le menu du jeu).
// Une ligne dont l'id commence par "*" est un événement envoyé à toutes les applications,
// par exemple "*ragdoll ok Ragdoll on" quand un raccourci clavier a lancé le ragdoll.
// Les autres ordres attendent dans une file que le Lua vienne les chercher.
// ---------------------------------------------------------------------------
static const char* CONNECTOR_VERSION = "0.20";

// Vrai quand on écrit dans un champ de texte du jeu (chat, nom d'une création…) : les raccourcis et les
// touches de No clip sont alors ignorés. Défini plus bas (namespace typing).
namespace typing { static bool Active(bool scan = true); }
// Succès Steam (Achievement manager) : ordres "ach …", traités par la DLL même dans le menu. Défini plus bas.
namespace ach { static void Handle(int conn, const std::string& id, const std::string& rest); }
static const unsigned short NET_PORT = 38799;
static const size_t MAX_LINE = 4096;         // taille maximale d'un ordre
static const size_t MAX_PENDING = 256;       // ordres en attente au maximum

struct PendingOrder { int conn; std::string line; };
static std::deque<PendingOrder> g_inbox;     // ordres reçus, pas encore lus par le Lua
static std::map<int, SOCKET> g_conns;        // applications connectées
// Jeton de sécurité (depuis la version 0.19) : si DLLModules/ScrapDeck.token existe (écrit par ScrapDeck),
// une application doit le donner en premier (« <id> auth <jeton> ») avant tout autre ordre ; sinon elle est
// déconnectée. Sans ce fichier : pas de jeton demandé (anciennes installations).
static std::map<int, std::string> g_authWait; // applications qui doivent encore donner le jeton
static int g_nextConn = 1;
static SRWLOCK g_netLock = SRWLOCK_INIT;
static volatile LONG64 g_lastPoll = 0;       // dernier passage du Lua (GetTickCount64)

// Vrai si le Lua est venu chercher des ordres il y a moins de 2 s (donc une partie est chargée)
static bool WorldLoaded() {
    LONG64 last = InterlockedCompareExchange64(&g_lastPoll, 0, 0);
    return last != 0 && (LONG64)GetTickCount64() - last < 2000;
}

static void SendLine(int conn, std::string text) {
    for (char& c : text) if (c == '\n' || c == '\r') c = ' ';
    text += '\n';
    AcquireSRWLockExclusive(&g_netLock);
    auto it = g_conns.find(conn);
    if (it != g_conns.end()) send(it->second, text.data(), (int)text.size(), 0);
    ReleaseSRWLockExclusive(&g_netLock);
}

// Envoie une ligne à toutes les applications connectées
static void Broadcast(std::string text) {
    for (char& c : text) if (c == '\n' || c == '\r') c = ' ';
    text += '\n';
    AcquireSRWLockExclusive(&g_netLock);
    for (auto& it : g_conns) if (!g_authWait.count(it.first)) send(it.second, text.data(), (int)text.size(), 0);
    ReleaseSRWLockExclusive(&g_netLock);
}

// ---------------------------------------------------------------------------
// Raccourcis clavier
//
// L'application envoie la liste complète :  hotkeys <mods>+<touche>=<ordre> ...
//   mods   : 1 = Ctrl, 2 = Shift, 4 = Alt (on additionne)
//   touche : code Windows de la touche ("virtual key"), ex. 117 = F6
//   ex.    : hotkeys 0+117=ragdoll 1+72=heal      ("hotkeys" seul = aucun raccourci)
// Les raccourcis ne marchent que tant qu'une application est connectée : la liste est oubliée
// quand la dernière application se déconnecte (elle la renvoie à chaque connexion).
// Un fil d'exécution regarde le clavier ~100 fois par seconde, seulement quand la fenêtre
// du jeu est au premier plan, et met l'ordre dans la file comme s'il venait de l'application.
// ---------------------------------------------------------------------------
struct Hotkey { int mods; int vk; std::string order; bool down; };
static std::vector<Hotkey> g_hotkeys;
static SRWLOCK g_hkLock = SRWLOCK_INIT;

static bool ParseHotkeys(const std::string& spec, std::vector<Hotkey>& out) {
    size_t pos = 0;
    while (pos < spec.size()) {
        size_t end = spec.find(' ', pos);
        if (end == std::string::npos) end = spec.size();
        std::string entry = spec.substr(pos, end - pos);
        pos = end + 1;
        if (entry.empty()) continue;
        int mods = 0, vk = 0, used = 0;
        if (sscanf(entry.c_str(), "%d+%d=%n", &mods, &vk, &used) != 2 || used == 0) return false;
        std::string order = entry.substr(used);
        if (order.empty() || mods < 0 || mods > 7 || vk < 1 || vk > 254) return false;
        for (char c : order) if (!isalnum((unsigned char)c) && c != '_') return false;
        out.push_back({ mods, vk, order, false });
        if (out.size() > 128) return false;
    }
    return true;
}

static void Rearm(const char* why);

static DWORD WINAPI KeyThread(LPVOID) {
    const DWORD self = GetCurrentProcessId();
    ULONGLONG lastWatch = 0;
    for (;;) {
        Sleep(10);
        // Toutes les demi-secondes : si le Lua ne passe plus depuis 3 s, la partie est fermée
        // (ou en pause) : on se rebranche pour la suivante. Ne dépend plus du Lua pour ça.
        ULONGLONG nowWatch = GetTickCount64();
        if (nowWatch - lastWatch > 500) {
            lastWatch = nowWatch;
            LONG64 last = InterlockedCompareExchange64(&g_lastPoll, 0, 0);
            if (!g_hooked && last != 0 && (LONG64)nowWatch - last > 3000) {
                InterlockedExchange64(&g_lastPoll, 0);
                Rearm("no game tick for 3 s");
            }
        }
        // Le jeu doit être la fenêtre au premier plan
        bool focused = false;
        HWND front = GetForegroundWindow();
        if (front) {
            DWORD pid = 0;
            GetWindowThreadProcessId(front, &pid);
            focused = pid == self;
        }
        int mods = 0;
        if (focused) {
            if (GetAsyncKeyState(VK_CONTROL) & 0x8000) mods |= 1;
            if (GetAsyncKeyState(VK_SHIFT) & 0x8000) mods |= 2;
            if (GetAsyncKeyState(VK_MENU) & 0x8000) mods |= 4;
        }
        // Dans le chat (ou un autre champ de texte), une touche tapée n'est pas un raccourci
        bool typing = focused && typing::Active();
        std::vector<std::string> fired;
        AcquireSRWLockExclusive(&g_hkLock);
        for (Hotkey& hk : g_hotkeys) {
            bool now = focused && !typing && mods == hk.mods && (GetAsyncKeyState(hk.vk) & 0x8000);
            if (now && !hk.down) fired.push_back(hk.order);   // on ne réagit qu'au moment de l'appui
            hk.down = now;
        }
        ReleaseSRWLockExclusive(&g_hkLock);

        for (const std::string& order : fired) {
            if (!WorldLoaded()) continue;
            Log("hotkeys: %s", order.c_str());
            AcquireSRWLockExclusive(&g_netLock);
            // conn -1 : la réponse sera envoyée à toutes les applications, avec l'id "*<ordre>"
            if (g_inbox.size() < MAX_PENDING) g_inbox.push_back({ -1, "*" + order + " " + order });
            ReleaseSRWLockExclusive(&g_netLock);
        }
    }
}

static bool ReadWholeFile(const std::wstring& path, std::string& out);

// Le jeton attendu (contenu de ScrapDeck.token, sans espaces ni fins de ligne), ou "" s'il n'y en a pas
static std::string ReadToken() {
    std::string text;
    if (!ReadWholeFile(g_dir + L"\\ScrapDeck.token", text)) return "";
    size_t a = text.find_first_not_of(" \t\r\n"), b = text.find_last_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    return text.substr(a, b - a + 1);
}

// Une ligne complète vient d'arriver d'une application
static void HandleLine(int conn, const std::string& line) {
    size_t sp = line.find(' ');
    std::string id = line.substr(0, sp);
    std::string rest = sp == std::string::npos ? "" : line.substr(sp + 1);
    if (id.empty() || rest.empty()) { SendLine(conn, (id.empty() ? "?" : id) + " err empty order"); return; }

    // Jeton de sécurité : le premier ordre doit être « auth <jeton> »
    std::string expected; bool waiting = false; SOCKET sock = INVALID_SOCKET;
    AcquireSRWLockShared(&g_netLock);
    auto w = g_authWait.find(conn);
    if (w != g_authWait.end()) { waiting = true; expected = w->second; }
    auto cs = g_conns.find(conn);
    if (cs != g_conns.end()) sock = cs->second;
    ReleaseSRWLockShared(&g_netLock);
    if (waiting) {
        if (rest == "auth " + expected) {
            AcquireSRWLockExclusive(&g_netLock);
            g_authWait.erase(conn);
            ReleaseSRWLockExclusive(&g_netLock);
            Log("net: application #%d gave the right token", conn);
            SendLine(conn, id + " ok auth");
            return;
        }
        Log("net: application #%d rejected (wrong or missing token), disconnecting it", conn);
        SendLine(conn, id + " err bad token: this program is not allowed to control the game");
        if (sock != INVALID_SOCKET) shutdown(sock, SD_BOTH);
        return;
    }
    if (rest.compare(0, 5, "auth ") == 0) { SendLine(conn, id + " ok auth"); return; }   // pas de jeton demandé

    if (rest == "ping") {
        SendLine(conn, id + " ok pong connector=" + CONNECTOR_VERSION + " world=" + (WorldLoaded() ? "yes" : "no"));
        return;
    }
    if (rest == "hotkeys" || rest.compare(0, 8, "hotkeys ") == 0) {
        std::string spec = rest.size() > 8 ? rest.substr(8) : "";
        std::vector<Hotkey> list;
        if (!ParseHotkeys(spec, list)) { SendLine(conn, id + " err bad hotkey list"); return; }
        AcquireSRWLockExclusive(&g_hkLock);
        g_hotkeys = list;
        ReleaseSRWLockExclusive(&g_hkLock);
        Log("hotkeys: %d set by application #%d", (int)list.size(), conn);
        SendLine(conn, id + " ok " + std::to_string(list.size()) + " hotkeys");
        return;
    }
    if (rest.compare(0, 4, "ach ") == 0) { ach::Handle(conn, id, rest.substr(4)); return; }
    if (!WorldLoaded()) { SendLine(conn, id + " err no world loaded"); return; }

    bool full;
    AcquireSRWLockExclusive(&g_netLock);
    full = g_inbox.size() >= MAX_PENDING;
    if (!full) g_inbox.push_back({ conn, line });
    ReleaseSRWLockExclusive(&g_netLock);
    if (full) SendLine(conn, id + " err too many pending orders");
}

// Un fil d'exécution par application connectée : lit les lignes
static DWORD WINAPI ConnThread(LPVOID param) {
    int conn = (int)(INT_PTR)param;
    SOCKET s;
    AcquireSRWLockShared(&g_netLock);
    s = g_conns[conn];
    ReleaseSRWLockShared(&g_netLock);

    std::string buf;
    char chunk[1024];
    for (;;) {
        int n = recv(s, chunk, sizeof(chunk), 0);
        if (n <= 0) break;
        buf.append(chunk, n);
        size_t nl;
        while ((nl = buf.find('\n')) != std::string::npos) {
            std::string line = buf.substr(0, nl);
            buf.erase(0, nl + 1);
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (!line.empty()) HandleLine(conn, line);
        }
        if (buf.size() > MAX_LINE) break;   // ligne trop longue : on coupe
    }

    bool last;
    AcquireSRWLockExclusive(&g_netLock);
    g_conns.erase(conn);
    g_authWait.erase(conn);
    last = g_conns.empty();
    ReleaseSRWLockExclusive(&g_netLock);
    closesocket(s);
    Log("net: application #%d disconnected", conn);
    if (last) {
        // Plus aucune application : plus de raccourcis clavier
        AcquireSRWLockExclusive(&g_hkLock);
        g_hotkeys.clear();
        ReleaseSRWLockExclusive(&g_hkLock);
    }
    return 0;
}

// Fil d'exécution principal du réseau : attend les applications
static DWORD WINAPI NetThread(LPVOID) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { Log("net: WSAStartup failed"); return 0; }
    SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (srv == INVALID_SOCKET) { Log("net: socket failed (%d)", WSAGetLastError()); return 0; }

    sockaddr_in addr = {};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(NET_PORT);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);   // 127.0.0.1 seulement : rien de visible depuis le réseau
    if (bind(srv, (sockaddr*)&addr, sizeof(addr)) != 0 || listen(srv, 4) != 0) {
        Log("net: cannot listen on 127.0.0.1:%d (%d)", NET_PORT, WSAGetLastError());
        closesocket(srv);
        return 0;
    }
    Log("net: listening on 127.0.0.1:%d", NET_PORT);

    for (;;) {
        SOCKET c = accept(srv, nullptr, nullptr);
        if (c == INVALID_SOCKET) { Sleep(200); continue; }
        int yes = 1;
        setsockopt(c, IPPROTO_TCP, TCP_NODELAY, (const char*)&yes, sizeof(yes));
        std::string token = ReadToken();   // relu à chaque connexion : ScrapDeck peut le changer sans relancer le jeu
        int conn;
        AcquireSRWLockExclusive(&g_netLock);
        conn = g_nextConn++;
        g_conns[conn] = c;
        if (!token.empty()) g_authWait[conn] = token;
        ReleaseSRWLockExclusive(&g_netLock);
        Log("net: application #%d connected%s", conn, token.empty() ? " (no token file: no check)" : ", waiting for its token");
        HANDLE t = CreateThread(nullptr, 0, ConnThread, (LPVOID)(INT_PTR)conn, 0, nullptr);
        if (t) CloseHandle(t);
    }
}

// Lua : conn, ligne = SD_NATIVE_POLL()   (rien si aucun ordre n'attend)
static int L_NativePoll(lua_State* L) {
    InterlockedExchange64(&g_lastPoll, (LONG64)GetTickCount64());
    PendingOrder order;
    bool have = false;
    AcquireSRWLockExclusive(&g_netLock);
    if (!g_inbox.empty()) { order = g_inbox.front(); g_inbox.pop_front(); have = true; }
    ReleaseSRWLockExclusive(&g_netLock);
    if (!have) return 0;
    lua.pushnumber(L, order.conn);
    lua.pushstring(L, order.line.c_str());
    return 2;
}

// Lua : SD_NATIVE_REPLY( conn, texte )
static int L_NativeReply(lua_State* L) {
    int conn = (int)lua.tonumber(L, 1);
    size_t n = 0;
    const char* s = lua.tolstring(L, 2, &n);
    if (s) {
        Log("net: -> #%d %.*s", conn, (int)n, s);
        if (conn < 0) Broadcast(std::string(s, n));   // réponse à un raccourci clavier
        else SendLine(conn, std::string(s, n));
    }
    return 0;
}

// ---------------------------------------------------------------------------
// No clip (fonction « mémoire », lot 3)
//
// Même méthode que le Toolkit d'origine, réécrite et vérifiée sur la version du jeu du 10/11/2026 :
//  - Chaque personnage a un « contrôleur » (classe C++ CharacterController du jeu), que le moteur
//    physique (Bullet) appelle à chaque pas : c'est la 2e fonction de sa table de méthodes.
//    On remplace cette case de la table par NoclipHook (on rappelle toujours la vraie fonction).
//  - On retrouve le contrôleur de l'hôte par sa position (le Lua nous la donne à chaque tick).
//  - Pour traverser les murs : on retire l'objet de collision du personnage du monde physique et on
//    le remet avec un masque de collision à 0 (il ne touche plus rien). Pour revenir : pareil avec
//    le masque d'origine.
//  - Pour se déplacer : pendant l'appel de la vraie fonction, on allume le drapeau « vol libre » du
//    contrôleur (pas de gravité, il suit la vitesse demandée) et on y écrit la vitesse voulue,
//    calculée d'après les touches et la direction du regard. Tout est remis juste après.
// La table de méthodes est retrouvée par le nom de la classe (survit aux mises à jour du jeu) ; les
// décalages ci-dessous, eux, peuvent changer : on vérifie quelques octets de la fonction du jeu
// avant de s'en servir, sinon le No clip se déclare « non pris en charge ».
// ---------------------------------------------------------------------------
namespace nc {
    // Décalages dans CharacterController (jeu du 10/11/2026)
    const int CC_OBJECT = 0x48;      // pointeur vers l'objet de collision (btCollisionObject)
    const int CC_VSPEED = 0x50;      // vitesse verticale (float)
    const int CC_SWIM = 0x68;        // 3 drapeaux (nage, plongée...) : éteints pendant le No clip
    const int CC_FLY = 0x70;         // drapeau « vol libre »
    const int CC_TARGET = 0x80;      // vitesse demandée (x, y, z, 0 en float)
    // Décalages Bullet (btCollisionObject / btBroadphaseProxy / table de btCollisionWorld)
    const int OBJ_ORIGIN = 0x40;     // position (x, y, z en float)
    const int OBJ_PROXY = 0xc8;      // m_broadphaseHandle
    const int OBJ_INDEX = 0xf4;      // m_worldArrayIndex
    const int PROXY_GROUP = 0x8;
    const int PROXY_MASK = 0xc;
    const int VT_ADD = 8;            // addCollisionObject( objet, groupe, masque )
    const int VT_REMOVE = 10;        // removeCollisionObject( objet )

    typedef void (*fn_update)(void* self, void* world, float dt);
    typedef void (*fn_add)(void* world, void* obj, int group, int mask);
    typedef void (*fn_remove)(void* world, void* obj);

    static SRWLOCK lock = SRWLOCK_INIT;      // protège les réglages venus du Lua
    static bool want = false;                // le Lua demande le No clip
    static ULONGLONG lastLua = 0;            // dernier appel du Lua
    static float pos[3] = {}, dir[3] = {};   // position et regard de l'hôte (donnés par le Lua)
    static float speed = 8.0f, fastSpeed = 32.0f;

    static int support = 0;                  // 0 = pas encore cherché, 1 = prêt, -1 = non pris en charge
    static fn_update original = nullptr;
    static BYTE* textLo = nullptr; static BYTE* textHi = nullptr;   // code de ScrapMechanic.exe

    // État côté moteur physique (touché seulement dans NoclipHook)
    static void* bound = nullptr;            // contrôleur de l'hôte
    static ULONGLONG lastSeen = 0;
    static bool applied = false;             // collisions retirées
    static int savedGroup = 0, savedMask = 0;
    static void* best = nullptr; static float bestDist = 0; static ULONGLONG candStart = 0;
    static volatile LONG status = 0;         // 0 off, 1 recherche du personnage, 2 actif, -1 échec
    static int vkW = 'W', vkA = 'A', vkS = 'S', vkD = 'D';

    static bool InText(void* p) { return (BYTE*)p >= textLo && (BYTE*)p < textHi; }

    static bool Find(const BYTE* hay, size_t n, const BYTE* needle, size_t m) {
        for (size_t i = 0; i + m <= n; ++i) if (memcmp(hay + i, needle, m) == 0) return true;
        return false;
    }

    // Table de méthodes d'une classe du jeu, retrouvée par son nom (informations RTTI de l'exe)
    static void** FindVtable(const char* mangled) {
        BYTE* base = (BYTE*)GetModuleHandleW(nullptr);
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt);
        size_t len = strlen(mangled) + 1;
        BYTE* name = nullptr;
        BYTE* rLo = nullptr; BYTE* rHi = nullptr;
        for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i) {
            BYTE* lo = base + sec[i].VirtualAddress;
            size_t size = sec[i].Misc.VirtualSize;
            if (memcmp(sec[i].Name, ".text", 6) == 0) { textLo = lo; textHi = lo + size; continue; }
            if (memcmp(sec[i].Name, ".rdata", 7) == 0) { rLo = lo; rHi = lo + size; }
            if (!name && (sec[i].Characteristics & IMAGE_SCN_MEM_READ) && !(sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE)
                && memcmp(sec[i].Name, ".rsrc", 6) != 0 && memcmp(sec[i].Name, ".reloc", 7) != 0)
                for (size_t k = 0; k + len <= size; ++k)
                    if (lo[k] == '.' && memcmp(lo + k, mangled, len) == 0) { name = lo + k; break; }
        }
        if (!name || !rLo || !textLo) return nullptr;
        DWORD tdRva = (DWORD)(name - 0x10 - base);
        for (BYTE* p = rLo + 0xc; p + 0xc <= rHi; p += 4) {
            if (*(DWORD*)p != tdRva) continue;
            BYTE* col = p - 0xc;                               // « complete object locator »
            if (*(DWORD*)col != 1 || *(DWORD*)(col + 4) != 0 || *(DWORD*)(col + 0x14) != (DWORD)(col - base)) continue;
            for (BYTE* q = rLo; q + 16 <= rHi; q += 8)
                if (*(BYTE**)q == col) return (void**)(q + 8);
        }
        return nullptr;
    }

    static void Hook(void* self, void* world, float dt);

    // Cherche la table du contrôleur et y branche Hook. Une seule fois.
    static void Setup() {
        if (support != 0) return;
        support = -1;
        void** vt = FindVtable(".?AVCharacterController@@");
        if (!vt || !InText(vt[1])) { Log("noclip: CharacterController not found in this game version"); return; }
        // Quelques instructions de la fonction du jeu, pour être sûr que les décalages sont les bons
        const BYTE* f = (const BYTE*)vt[1];
        static const BYTE s1[] = { 0x80, 0xb9, 0x35, 0x01, 0x00, 0x00, 0x00 };   // cmp byte [rcx+0x135],0
        static const BYTE s2[] = { 0x80, 0x79, 0x74, 0x00 };                     // cmp byte [rcx+0x74],0
        static const BYTE s3[] = { 0x4c, 0x8b, 0x41, 0x48 };                     // mov r8,[rcx+0x48]
        static const BYTE s4[] = { 0x80, 0x7b, 0x70, 0x00 };                     // cmp byte [rbx+0x70],0
        static const BYTE s5[] = { 0x80, 0x7b, 0x6a, 0x00 };                     // cmp byte [rbx+0x6a],0
        static const BYTE s6[] = { 0x41, 0x0f, 0x28, 0x40, 0x40 };               // movaps xmm0,[r8+0x40]
        if ((size_t)(textHi - f) < 0x400 || !Find(f, 0x60, s1, sizeof s1) || !Find(f, 0x60, s2, sizeof s2)
            || !Find(f, 0x80, s3, sizeof s3) || !Find(f, 0x400, s4, sizeof s4) || !Find(f, 0x400, s5, sizeof s5)
            || !Find(f, 0x80, s6, sizeof s6)) {
            Log("noclip: the game's character code changed (game update?), No clip is disabled");
            return;
        }
        // Touches de déplacement d'après leur place sur le clavier (ZQSD en AZERTY = WASD en QWERTY)
        int v;
        if ((v = MapVirtualKeyW(0x11, MAPVK_VSC_TO_VK))) vkW = v;
        if ((v = MapVirtualKeyW(0x1e, MAPVK_VSC_TO_VK))) vkA = v;
        if ((v = MapVirtualKeyW(0x1f, MAPVK_VSC_TO_VK))) vkS = v;
        if ((v = MapVirtualKeyW(0x20, MAPVK_VSC_TO_VK))) vkD = v;
        original = (fn_update)vt[1];
        DWORD old;
        if (!VirtualProtect(&vt[1], sizeof(void*), PAGE_READWRITE, &old)) { Log("noclip: cannot patch the method table"); return; }
        InterlockedExchangePointer(&vt[1], (void*)Hook);
        VirtualProtect(&vt[1], sizeof(void*), old, &old);
        support = 1;
        Log("noclip: ready (controller table %p, keys %d %d %d %d)", (void*)vt, vkW, vkA, vkS, vkD);
    }

    // Remet l'objet de collision dans le monde avec le masque donné. Vrai si c'est bien fait.
    static bool Readd(BYTE* c, void* world, int group, int mask) {
        BYTE* obj = *(BYTE**)(c + CC_OBJECT);
        void** wvt = *(void***)world;
        if (!obj || !InText(wvt[VT_ADD]) || !InText(wvt[VT_REMOVE])) return false;
        if (*(BYTE**)(obj + OBJ_PROXY)) ((fn_remove)wvt[VT_REMOVE])(world, obj);
        if (*(BYTE**)(obj + OBJ_PROXY)) return false;
        ((fn_add)wvt[VT_ADD])(world, obj, group, mask);
        BYTE* proxy = *(BYTE**)(obj + OBJ_PROXY);
        return proxy && *(int*)(proxy + PROXY_GROUP) == group && *(int*)(proxy + PROXY_MASK) == mask;
    }

    static bool RemoveCollisions(BYTE* c, void* world) {
        BYTE* obj = *(BYTE**)(c + CC_OBJECT);
        BYTE* proxy = obj ? *(BYTE**)(obj + OBJ_PROXY) : nullptr;
        if (!proxy || *(int*)(obj + OBJ_INDEX) < 0) return false;
        int group = *(int*)(proxy + PROXY_GROUP), mask = *(int*)(proxy + PROXY_MASK);
        if (mask == 0) return false;
        savedGroup = group; savedMask = mask;
        if (Readd(c, world, group, 0)) { Log("noclip: collisions off (group %d, mask %d)", group, mask); return true; }
        Readd(c, world, group, mask);
        return false;
    }

    static void RestoreCollisions(BYTE* c, void* world) {
        BYTE* obj = *(BYTE**)(c + CC_OBJECT);
        BYTE* proxy = obj ? *(BYTE**)(obj + OBJ_PROXY) : nullptr;
        // On ne touche que si c'est bien l'état qu'on a laissé
        if (proxy && *(int*)(proxy + PROXY_MASK) == 0 && *(int*)(proxy + PROXY_GROUP) == savedGroup) {
            bool ok = Readd(c, world, savedGroup, savedMask);
            Log("noclip: collisions %s", ok ? "restored" : "could NOT be restored");
        }
    }

    static bool GameFocused() {
        HWND front = GetForegroundWindow();
        DWORD pid = 0;
        if (front) GetWindowThreadProcessId(front, &pid);
        return pid == GetCurrentProcessId();
    }
    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

    // Appelée par le moteur physique pour chaque personnage, à chaque pas
    static void Hook(void* self, void* world, float dt) {
        BYTE* c = (BYTE*)self;
        ULONGLONG now = GetTickCount64();
        float p[3], d[3], sp, fsp;
        AcquireSRWLockShared(&lock);
        bool on = want && now - lastLua < 500;       // plus de nouvelles du Lua : on arrête
        memcpy(p, pos, sizeof p); memcpy(d, dir, sizeof d); sp = speed; fsp = fastSpeed;
        ReleaseSRWLockShared(&lock);

        if (bound && bound != self && now - lastSeen > 300) {   // personnage disparu (téléportation, mort...)
            bound = nullptr; applied = false;
        }
        if (bound == self) {
            lastSeen = now;
            if (!on) {
                if (applied) RestoreCollisions(c, world);
                bound = nullptr; applied = false;
                InterlockedExchange(&status, 0);
                original(self, world, dt);
                return;
            }
            if (!applied) {
                if (!RemoveCollisions(c, world)) {
                    Log("noclip: could not remove the character's collisions");
                    bound = nullptr;
                    InterlockedExchange(&status, -1);
                    AcquireSRWLockExclusive(&lock); want = false; ReleaseSRWLockExclusive(&lock);
                    original(self, world, dt);
                    return;
                }
                applied = true;
                InterlockedExchange(&status, 2);
            }
            // Vitesse voulue d'après les touches et le regard
            float f = 0, s = 0, u = 0; bool fast = false;
            if (GameFocused() && !typing::Active(false)) {   // pas pendant qu'on écrit dans le chat
                f = (float)Down(vkW) - (float)Down(vkS);
                s = (float)Down(vkD) - (float)Down(vkA);
                u = (float)Down(VK_SPACE) - (float)Down(VK_CONTROL);
                fast = Down(VK_SHIFT);
            }
            float h = sqrtf(d[0] * d[0] + d[1] * d[1]);
            float rx = h > 0.0001f ? d[1] / h : 1.0f, ry = h > 0.0001f ? -d[0] / h : 0.0f;
            float v[4] = { f * d[0] + s * rx, f * d[1] + s * ry, f * d[2] + u, 0 };
            float len = sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
            float k = (fast ? fsp : sp) / (len > 1.0f ? len : 1.0f);
            v[0] *= k; v[1] *= k; v[2] *= k;

            BYTE flags[3]; float target[4]; BYTE fly = c[CC_FLY];
            memcpy(flags, c + CC_SWIM, 3); memcpy(target, c + CC_TARGET, sizeof target);
            memset(c + CC_SWIM, 0, 3);
            c[CC_FLY] = 1;
            *(float*)(c + CC_VSPEED) = 0;
            memcpy(c + CC_TARGET, v, sizeof v);
            original(self, world, dt);
            memcpy(c + CC_TARGET, target, sizeof target);
            c[CC_FLY] = fly;
            memcpy(c + CC_SWIM, flags, 3);
            return;
        }
        if (on && !bound) {
            // Quel personnage est celui de l'hôte ? Le plus proche de la position donnée par le Lua,
            // sur 100 ms d'observation.
            BYTE* obj = *(BYTE**)(c + CC_OBJECT);
            if (obj) {
                float* o = (float*)(obj + OBJ_ORIGIN);
                float dx = o[0] - p[0], dy = o[1] - p[1], dz = o[2] - p[2];
                float dist = dx * dx + dy * dy;
                if (dist < 1.0f && dz > -2.0f && dz < 2.0f) {
                    if (!candStart) { candStart = now; best = nullptr; }
                    if (!best || dist < bestDist || best == self) { best = self; bestDist = dist; }
                }
            }
            if (candStart && now - candStart >= 100) {
                bound = best; lastSeen = now; applied = false;
                candStart = 0; best = nullptr;
            }
        }
        if (!on) { candStart = 0; best = nullptr; }
        original(self, world, dt);
    }
}

// Lua : état = SD_NATIVE_NOCLIP( on, px, py, pz, dx, dy, dz, vitesse, vitesseRapide )
// À appeler à chaque tick tant que le No clip est allumé (sans nouvelles depuis 0,5 s, il s'arrête).
// état : "off", "searching" (cherche le personnage), "on", "failed", "unsupported"
static int L_NativeNoclip(lua_State* L) {
    bool on = lua.toboolean(L, 1) != 0;
    if (on) nc::Setup();
    if (nc::support != 1) { lua.pushstring(L, on ? "unsupported" : "off"); return 1; }
    // Après un échec, on attend que le Lua éteigne avant de réessayer
    if (on && InterlockedCompareExchange(&nc::status, 0, 0) == -1) { lua.pushstring(L, "failed"); return 1; }
    AcquireSRWLockExclusive(&nc::lock);
    if (on && !nc::want) InterlockedExchange(&nc::status, 1);
    nc::want = on;
    nc::lastLua = GetTickCount64();
    if (on) {
        for (int i = 0; i < 3; ++i) { nc::pos[i] = (float)lua.tonumber(L, 2 + i); nc::dir[i] = (float)lua.tonumber(L, 5 + i); }
        float sp = (float)lua.tonumber(L, 8), fsp = (float)lua.tonumber(L, 9);
        if (sp > 0.1f && sp < 1000.0f) nc::speed = sp;
        if (fsp > 0.1f && fsp < 1000.0f) nc::fastSpeed = fsp;
    }
    ReleaseSRWLockExclusive(&nc::lock);
    LONG st = InterlockedCompareExchange(&nc::status, 0, 0);
    if (!on && st == -1) InterlockedExchange(&nc::status, 0);
    lua.pushstring(L, st == 2 ? "on" : st == 1 ? "searching" : st == -1 ? "failed" : "off");
    return 1;
}

// ---------------------------------------------------------------------------
// Est-ce qu'on écrit dans un champ de texte du jeu ?
//
// L'interface du jeu utilise MyGUI (intégrée dans ScrapMechanic.exe). Son gestionnaire de clavier
// (MyGUI::InputManager, un seul objet) garde un pointeur vers le widget qui reçoit le clavier. Quand on
// écrit dans le chat, c'est un champ de texte (MyGUI::EditBox, cf. Data/Gui/Layouts/Chat/Chat.layout).
//  1. On retrouve la table de méthodes d'InputManager par son nom RTTI, puis l'objet lui-même : un
//     pointeur rangé dans les données de l'exe (MyGUI garde l'instance dans une variable globale) vers un
//     objet qui commence par cette table. Recherche refaite toutes les 3 s tant qu'on ne l'a pas trouvé.
//  2. Ensuite, on regarde les premiers champs de l'objet : si l'un pointe vers un EditBox (ou une classe
//     dérivée, d'après les informations RTTI de l'objet pointé), on est en train d'écrire.
// Pas de décalage fixe : ça devrait survivre aux mises à jour du jeu. Toutes les lectures passent par
// ReadProcessMemory (une adresse invalide ne fait pas planter le jeu). Le journal note les changements.
// ---------------------------------------------------------------------------
namespace typing {
    static SRWLOCK lock = SRWLOCK_INIT;
    static int support = 0;                     // 0 = pas encore cherché, 1 = prêt, -1 = non pris en charge
    static void** vtInput = nullptr;            // table de méthodes de MyGUI::InputManager
    static BYTE* imageLo = nullptr; static BYTE* imageHi = nullptr;
    static BYTE* manager = nullptr;             // l'objet InputManager
    static ULONGLONG lastSearch = 0, lastCheck = 0;
    static bool cached = false;
    static std::map<void*, std::string> classes;   // table de méthodes -> "" ou nom de la classe EditBox trouvée

    static bool Read(const void* p, void* out, size_t n) {
        SIZE_T got = 0;
        return p && ReadProcessMemory(GetCurrentProcess(), p, out, n, &got) && got == n;
    }
    static bool InImage(ULONGLONG v) { return v >= (ULONGLONG)imageLo && v < (ULONGLONG)imageHi; }
    static bool Plausible(ULONGLONG v) { return v >= 0x10000 && v < 0x7FFFFFFF0000ULL && (v & 7) == 0; }

    // L'objet pointé est-il un EditBox (ou dérivé) ? D'après la hiérarchie RTTI de sa table de méthodes.
    static bool IsEditBox(ULONGLONG obj, std::string* name) {
        ULONGLONG vt = 0;
        if (!Read((void*)obj, &vt, 8) || !InImage(vt)) return false;
        auto it = classes.find((void*)vt);
        if (it == classes.end()) {
            std::string found;
            ULONGLONG colAddr = 0;
            DWORD col[6] = {};
            if (Read((void*)(vt - 8), &colAddr, 8) && InImage(colAddr) && Read((void*)colAddr, col, sizeof col) && col[0] == 1) {
                DWORD chd[4] = {};
                if (Read(imageLo + col[4], chd, sizeof chd) && chd[2] > 0 && chd[2] < 64) {
                    std::vector<DWORD> bases(chd[2]);
                    if (Read(imageLo + chd[3], bases.data(), bases.size() * 4)) {
                        char first[96] = {};
                        Read(imageLo + col[3] + 0x10, first, sizeof first - 1);
                        for (DWORD b : bases) {
                            DWORD bcd = 0;
                            char nm[32] = {};
                            if (Read(imageLo + b, &bcd, 4) && Read(imageLo + bcd + 0x10, nm, sizeof nm - 1)
                                && strcmp(nm, ".?AVEditBox@MyGUI@@") == 0) { found = first; break; }
                        }
                    }
                }
            }
            if (classes.size() > 4096) classes.clear();
            it = classes.emplace((void*)vt, found).first;
        }
        if (name) *name = it->second;
        return !it->second.empty();
    }

    static void Setup() {
        support = -1;
        BYTE* base = (BYTE*)GetModuleHandleW(nullptr);
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        imageLo = base;
        imageHi = base + nt->OptionalHeader.SizeOfImage;
        vtInput = nc::FindVtable(".?AVInputManager@MyGUI@@");
        if (!vtInput) { Log("typing: MyGUI InputManager not found, shortcuts stay active in the chat"); return; }
        support = 1;
    }

    // Cherche l'objet InputManager : un pointeur dans les données modifiables de l'exe vers un objet qui
    // commence par la table de méthodes d'InputManager
    static void FindManager() {
        BYTE* base = imageLo;
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt);
        for (int i = 0; i < nt->FileHeader.NumberOfSections && !manager; ++i) {
            if (!(sec[i].Characteristics & IMAGE_SCN_MEM_WRITE) || (sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE)) continue;
            ULONGLONG* lo = (ULONGLONG*)(base + sec[i].VirtualAddress);
            size_t count = sec[i].Misc.VirtualSize / 8;
            for (size_t k = 0; k < count; ++k) {
                ULONGLONG v = lo[k];
                if (!Plausible(v) || InImage(v)) continue;
                ULONGLONG first = 0;
                if (Read((void*)v, &first, 8) && first == (ULONGLONG)vtInput) { manager = (BYTE*)v; break; }
            }
        }
        if (manager) Log("typing: MyGUI InputManager found at %p", (void*)manager);
    }

    // scan = false : ne pas lancer la recherche de l'objet (lente), ex. depuis la physique du jeu (No clip)
    static bool Active(bool scan) {
        ULONGLONG now = GetTickCount64();
        AcquireSRWLockExclusive(&lock);
        if (support == 0) Setup();
        bool result = false;
        if (support == 1) {
            if (now - lastCheck < 30) {
                result = cached;          // déjà regardé il y a moins de 30 ms
            } else {
                lastCheck = now;
                ULONGLONG first = 0;
                if (manager && (!Read(manager, &first, 8) || first != (ULONGLONG)vtInput)) {
                    Log("typing: InputManager moved, searching again");
                    manager = nullptr;
                }
                if (!manager && scan && now - lastSearch > 3000) {
                    lastSearch = now;
                    FindManager();
                }
                std::string name;
                if (manager) {
                    ULONGLONG fields[64] = {};
                    if (Read(manager, fields, sizeof fields))
                        for (int k = 1; k < 64 && !result; ++k)
                            if (Plausible(fields[k]) && !InImage(fields[k]) && IsEditBox(fields[k], &name)) result = true;
                }
                if (result != cached) Log("typing: %s", result ? ("text field active (" + name + "), shortcuts paused").c_str() : "text field closed, shortcuts active");
                cached = result;
            }
        }
        ReleaseSRWLockExclusive(&lock);
        return result;
    }
}

// ---------------------------------------------------------------------------
// Destructible bedrock (fonction « mémoire », lot 3)
//
// Chaque matière de terrain peut être marquée « indestructible » dans les fichiers du jeu. Le moteur
// en fait un masque par monde, et à chaque demande de creusage il retire ces matières de la demande :
//     movzx ecx, byte [rbx+masque]   ; matières indestructibles
//     not   ecx
//     movzx eax, byte [r8+0x10]      ; matières demandées
//     and   ecx, eax
//     mov   [r8+0x10], ecx
// On remplace la 1re instruction par « xor ecx,ecx » (aucune matière indestructible) ; pour revenir,
// on remet les octets d'origine. L'endroit est retrouvé par ces octets (le décalage du masque est
// libre), et il doit être unique dans le jeu, sinon on ne touche à rien.
// ---------------------------------------------------------------------------
namespace bedrock {
    static BYTE* site = nullptr;
    static BYTE saved[7];
    static int support = 0;      // 0 = pas encore cherché, 1 = prêt, -1 = non pris en charge
    static bool patched = false;

    static void Setup() {
        if (support != 0) return;
        support = -1;
        BYTE* base = (BYTE*)GetModuleHandleW(nullptr);
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt);
        static const BYTE head[] = { 0x0f, 0xb6, 0x8b };
        static const BYTE tail[] = { 0xf7, 0xd1, 0x41, 0x0f, 0xb6, 0x40, 0x10, 0x23, 0xc8, 0x41, 0x89, 0x48, 0x10 };
        int found = 0;
        for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i) {
            if (memcmp(sec[i].Name, ".text", 6) != 0) continue;
            BYTE* lo = base + sec[i].VirtualAddress;
            size_t size = sec[i].Misc.VirtualSize;
            for (size_t k = 0; k + 7 + sizeof tail <= size; ++k)
                if (lo[k] == head[0] && memcmp(lo + k, head, 3) == 0 && memcmp(lo + k + 7, tail, sizeof tail) == 0) {
                    site = lo + k;
                    ++found;
                }
        }
        if (found != 1) { Log("bedrock: terrain protection code not found (%d matches), game update?", found); site = nullptr; return; }
        memcpy(saved, site, 7);
        support = 1;
        Log("bedrock: ready (code at %p)", (void*)site);
    }

    static bool Set(bool on) {
        if (on) Setup();
        if (support != 1) return false;
        if (on == patched) return true;
        static const BYTE none[7] = { 0x31, 0xc9, 0x0f, 0x1f, 0x44, 0x00, 0x00 };   // xor ecx,ecx ; nop (5 octets)
        DWORD old;
        if (!VirtualProtect(site, 7, PAGE_EXECUTE_READWRITE, &old)) { Log("bedrock: cannot change the game code"); return false; }
        memcpy(site, on ? none : saved, 7);
        VirtualProtect(site, 7, old, &old);
        FlushInstructionCache(GetCurrentProcess(), site, 7);
        patched = on;
        Log("bedrock: terrain protection %s", on ? "off" : "back on");
        return true;
    }
}

// Lua : ok = SD_NATIVE_BEDROCK( on )   (faux si cette version du jeu n'est pas prise en charge)
static int L_NativeBedrock(lua_State* L) {
    bool on = lua.toboolean(L, 1) != 0;
    lua.pushboolean(L, bedrock::Set(on) ? 1 : 0);
    return 1;
}

static std::unordered_set<const void*>* g_seen = nullptr;  // fonctions déjà examinées
static SRWLOCK g_setLock = SRWLOCK_INIT;

// La partie se ferme : on se rebranche pour la partie suivante
static void Rearm(const char* why) {
    if (g_hooked) return;
    AcquireSRWLockExclusive(&g_setLock);
    g_seen->clear();
    ReleaseSRWLockExclusive(&g_setLock);
    SetHooks(true);
    static int count = 0;
    if (count++ < 50) Log("%s: hooks back on, waiting for the next world", why);
}

// Appelée par le Lua quand la partie se ferme
static int L_NativeRearm(lua_State*) {
    Rearm("world closing");
    return 0;
}

// ---------------------------------------------------------------------------
// Chargement des fichiers Lua
// ---------------------------------------------------------------------------
static bool ReadWholeFile(const std::wstring& path, std::string& out) {
    HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER size;
    if (!GetFileSizeEx(h, &size) || size.QuadPart > 16 * 1024 * 1024) { CloseHandle(h); return false; }
    out.resize((size_t)size.QuadPart);
    DWORD got = 0;
    BOOL ok = out.empty() ? TRUE : ReadFile(h, &out[0], (DWORD)out.size(), &got, nullptr);
    CloseHandle(h);
    return ok && got == out.size();
}

// ---------------------------------------------------------------------------
// Petites modifications du code du jeu, par groupes nommés (fonctions « mémoire », lot 3)
//
// Un groupe = une fonction de ScrapDeck = un ou plusieurs endroits du code du jeu. Chaque endroit est
// retrouvé par ses octets ("??" = octet libre) et doit être unique dans le jeu ; si un seul manque,
// le groupe entier est « non pris en charge » et on ne touche à rien.
// Les groupes « persist » sont notés dans DLLModules/ScrapDeck.cfg et remis dès le lancement du jeu
// (certains menus du jeu sont construits au chargement du monde, avant que ScrapDeck ne parle).
//
// liftmenu : en Survie, le jeu cache deux boutons du menu du Lift (dans ExportGui et ImportGui :
//   importer une création, supprimer une création) et refuse deux actions liées. Partout, le test est
//   « état == 14, ou état == 15 et mode == 3 → restreint » ; on remplace le 1er saut par un saut
//   direct vers la branche « pas restreint ». Ce sont les 4 endroits que modifie le Toolkit d'origine.
// ---------------------------------------------------------------------------
namespace patch {
    // pattern : octets à chercher ; offset : où écrire à partir du début trouvé ; bytes : ce qu'on écrit.
    // section : où chercher (".text" = le code, par défaut ; ".data" = les données modifiables).
    // follow : si non nul, à cet endroit du motif se trouve l'adresse relative (4 octets) d'une constante
    //   lue par l'instruction ; on écrit alors dans cette constante (offset compté depuis elle).
    // expect : octets qu'on doit trouver avant d'écrire (sinon : non pris en charge).
    struct Site {
        const char* pattern; int offset; const char* bytes;
        const char* section; int follow; const char* expect;
        BYTE* addr; BYTE saved[80]; BYTE fresh[80]; int len;
    };
    struct Group { const char* name; bool persist; Site* sites; int count; int support; bool on; };

    static Site liftMenu[] = {
        // ExportGui : bouton caché en Survie
        { "83 f8 0e 74 32 83 f8 0f 75 09 83 3d ?? ?? ?? ?? 03 74 24 48 8d 15 ?? ?? ?? ?? 49 8b ce e8", 3, "eb 0e" },
        // ImportGui : bouton caché en Survie
        { "83 f8 0e 74 32 83 f8 0f 75 09 83 3d ?? ?? ?? ?? 03 74 24 48 8d 15 ?? ?? ?? ?? 48 8b ce e8", 3, "eb 0e" },
        // Deux contrôles liés (mêmes endroits que le Toolkit d'origine)
        { "83 f9 0e 74 0e 83 f9 0f 75 17 83 3d ?? ?? ?? ?? 03 75 0e 48 83 b8 c8 00 00 00 00", 3, "eb 1c" },
        { "83 f8 0e 74 13 83 f8 0f 75 09 83 3d ?? ?? ?? ?? 03 74 05 41 b6 01 eb 23", 3, "eb 0e" },
    };
    // liftlimits : deux limites du moteur quand on monte ou descend le Lift.
    //  1. Le niveau est bloqué à 20 crans (5 m) : « mov eax,20 ; cmp ebx,eax ; cmovg ebx,eax ».
    //     On remplace 20 par 250 crans (62,5 m). (Pas plus : on ne sait pas si le niveau passe quelque
    //     part dans un seul octet.)
    //  2. Avant de bouger, le moteur vérifie que la création ne traverse rien au nouveau niveau
    //     (« call verif ; test al,al ; je ne_pas_bouger »). On garde l'appel (au cas où il prépare
    //     quelque chose) mais on ignore sa réponse : le saut est remplacé par un « nop » de 2 octets.
    static Site liftLimits[] = {
        { "85 db 41 0f 48 dc b8 14 00 00 00 3b d8 0f 4f d8 41 89 1e", 7, "fa 00 00 00" },
        { "8d 14 18 03 17 48 8b ce e8 ?? ?? ?? ?? 84 c0 74 52 45 8b 3e 41 03 df 03 1f", 15, "66 90" },
    };

    // Réglages d'affichage (mêmes endroits et mêmes valeurs que le Toolkit d'origine, revérifiés dans le
    // jeu du 10/11/2026). Tout se passe chez celui qui a la DLL : ça ne change que son écran.
    //
    // renderdist (Unlimited render distance) :
    //  1. Distance d'affichage selon le réglage graphique : 4 constantes (672, 1088, 1408, 2048 m), lues
    //     seulement par 4 petites fonctions du même genre (vérifié : aucune autre utilisation). → 32768 m.
    //  2. Table des distances (au carré) de 4 niveaux de détail × 4 réglages → 2^30 (32768 m), et nombre
    //     de cases du monde parcourues autour du joueur (23 à 93 de côté) → 545, juste de quoi couvrir tout
    //     le monde (272 cases) où qu'on soit. (L'original met 1025 ; la boucle fait côté × côté tours.)
    //  3. Trois tests de distance du moteur forcés (« trop loin, ne pas dessiner » → jamais), et un
    //     drapeau (0x20000) qui n'est plus ajouté aux réglages de rendu.
    //  4. Le « niveau de qualité » rendu pour chaque réglage graphique est mis au plus haut (0x20).
    static const char* RENDER_CONSTS =
        "83 e8 01 74 ?? 83 f8 01 75 ?? f3 0f 10 05 ?? ?? ?? ?? eb ?? f3 0f 10 05 ?? ?? ?? ?? eb ?? "
        "f3 0f 10 05 ?? ?? ?? ?? eb ?? f3 0f 10 05 ?? ?? ?? ?? f3 44 0f 11 8b 00 01 00 00";
    static const char* RENDER_QUALITY = "83 fa 01 75 ?? b8 20 00 00 00 c3 b8 16 00 00 00 c3 b8 11 00 00 00 c3 b8 07 00 00 00 c3";
    static Site renderDist[] = {
        { RENDER_CONSTS, 0, "00 00 00 47", ".text", 0x0e, "00 00 00 45" },   // 2048 → 32768
        { RENDER_CONSTS, 0, "00 00 00 47", ".text", 0x18, "00 00 b0 44" },   // 1408 → 32768
        { RENDER_CONSTS, 0, "00 00 00 47", ".text", 0x22, "00 00 88 44" },   // 1088 → 32768
        { RENDER_CONSTS, 0, "00 00 00 47", ".text", 0x2c, "00 00 28 44" },   //  672 → 32768
        { "00 40 1c 46 00 c8 e1 46 00 42 ef 47 00 40 04 49 00 08 84 47 00 00 c8 47 80 4c ce 48 00 40 04 4a "
          "00 10 3d 47 00 c1 45 48 40 56 5c 49 00 c8 94 4a 00 20 99 47 80 f8 a9 48 20 bc be 49 00 40 04 4b "
          "17 00 00 00 2f 00 00 00 45 00 00 00 5d 00 00 00", 0,
          "00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e "
          "00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e 00 00 80 4e "
          "21 02 00 00 21 02 00 00 21 02 00 00 21 02 00 00", ".data" },
        // « test [rdx+390h],400h ; ... ; jne » → « jns » (toujours pris : comme si le drapeau était là)
        { "f7 82 90 03 00 00 00 04 00 00 49 8b f8 4c 89 44 24 78 4c 8b ea 48 8b f1 48 89 4c 24 40 0f 85", 30, "89" },
        // « comiss ; ja » → « js » (jamais pris)
        { "66 0f 6f c1 66 0f 73 d8 04 0f 5d c1 0f 2f c7 77 ?? b0 01 e9 ?? ?? ?? ?? 0f 28 4d b0", 15, "78" },
        // « cmp qword [rbp+168h],0 ; je » → « jae » (toujours pris)
        { "40 32 f6 48 83 bd 68 01 00 00 00 0f 84", 12, "83" },
        // « mov edx,20000h » → « mov edx,0 »
        { "41 80 bc 24 24 14 01 00 00 74 ?? ba 00 00 02 00 48 8d 4d ac e8", 14, "00" },
        // « mov eax,16h / 11h / 7 » → 20h
        { RENDER_QUALITY, 12, "20" },
        { RENDER_QUALITY, 18, "20" },
        { RENDER_QUALITY, 24, "20" },
    };
    // fulldetail (Full detail) : drapeaux de rendu « edx = 100h » → 158h, et les 6 facteurs de distance des
    // niveaux de détail (1 ; 2 ; 3 ; 1,5) multipliés par 65536 (octet du haut 3f → 47, 40 → 48).
    // lodrange (Unlimited LOD range) : autre drapeau de rendu, « r8d = 200h » → 240h.
    // Les deux retouchent la même instruction (octets différents) : le motif laisse ces octets libres et
    // « expect » vérifie qu'ils sont d'origine.
    static const char* RENDER_FLAGS = "49 8d 8c 24 98 62 00 00 e8 ?? ?? ?? ?? ba ?? 01 00 00 41 b8 ?? 02 00 00";
    static const char* LOD_SCALES =
        "83 ff 01 75 ?? c7 45 a8 00 00 80 3f c7 45 a4 00 00 80 3f e8 ?? ?? ?? ?? f3 44 0f 10 0d ?? ?? ?? ?? "
        "eb ?? 3b fb 75 ?? c7 45 a8 00 00 00 40 c7 45 a4 00 00 80 3f e8 ?? ?? ?? ?? f3 44 0f 10 0d ?? ?? ?? ?? "
        "eb ?? c7 45 a8 00 00 40 40 c7 45 a4 00 00 c0 3f";
    static Site fullDetail[] = {
        { RENDER_FLAGS, 14, "58", ".text", 0, "00" },
        { LOD_SCALES, 11, "47" },
        { LOD_SCALES, 18, "47" },
        { LOD_SCALES, 45, "48" },
        { LOD_SCALES, 52, "47" },
        { LOD_SCALES, 75, "48" },
        { LOD_SCALES, 82, "47" },
    };
    static Site lodRange[] = {
        { RENDER_FLAGS, 20, "40", ".text", 0, "00" },
    };

    // achievements (Achievement manager) : quand des fichiers du jeu sont modifiés (mods « fichiers »), le
    // gestionnaire de succès du moteur (AchievementManager.cpp) garde un drapeau à vrai (octet +377h de
    // l'objet) et ignore alors les événements de succès (« Achievement Event will not be processed core
    // files modified ») ainsi que les succès calculés d'après les statistiques. Deux endroits le lisent :
    //  1. « cmp byte [rdi+377h],0 ; je traiter » → « jmp traiter » (toujours traité) ;
    //  2. « cmp [rcx+377h],r12b ; jne passer » → 6 « nop » (on ne passe plus).
    // Retrouvé dans le jeu du 13/11/2026 (motifs uniques). Retenu d'un lancement à l'autre.
    static Site achievements[] = {
        { "80 bf 77 03 00 00 00 74 ?? 48 8d 1d", 7, "eb", ".text", 0, "74" },
        { "44 38 a1 77 03 00 00 0f 85", 7, "90 90 90 90 90 90", ".text", 0, "0f 85" },
    };

    // voxelrescue (allumé pendant le No clip) : le gestionnaire du terrain creusable du moteur
    // (VoxelTerrainManager.cpp) suit chaque personnage et retient sa dernière position « valide ». Quand
    // le personnage est enfoncé dans la roche (proportion mesurée >= 0,65), il est renvoyé à cette position
    // (« comiss xmm6,xmm9 ; jb rien_à_faire » puis le retour en arrière). Dans la mine, tout est roche :
    // le No clip y était sans cesse ramené en arrière. On remplace « jb » (0f 82 + saut) par « nop ; jmp »
    // avec le même saut (90 e9 + saut) : on ne renvoie plus personne en arrière. Jeu du 13/11/2026.
    static Site voxelRescue[] = {
        { "41 0f 2f f1 0f 82 ?? ?? ?? ?? c7 43 50 00 00 00 00 83 7b 2c 00 75 ?? 41 b8 e4 01 00 00", 4, "90 e9", ".text", 0, "0f 82" },
    };

    static Group groups[] = {
        { "voxelrescue", false, voxelRescue, (int)(sizeof voxelRescue / sizeof voxelRescue[0]), 0, false },
        { "liftmenu", true, liftMenu, (int)(sizeof liftMenu / sizeof liftMenu[0]), 0, false },
        { "liftlimits", false, liftLimits, (int)(sizeof liftLimits / sizeof liftLimits[0]), 0, false },
        { "renderdist", false, renderDist, (int)(sizeof renderDist / sizeof renderDist[0]), 0, false },
        { "fulldetail", false, fullDetail, (int)(sizeof fullDetail / sizeof fullDetail[0]), 0, false },
        { "lodrange", false, lodRange, (int)(sizeof lodRange / sizeof lodRange[0]), 0, false },
        { "achievements", true, achievements, (int)(sizeof achievements / sizeof achievements[0]), 0, false },
    };

    static int Parse(const char* text, BYTE* bytes, bool* wild, int max) {
        int n = 0;
        for (const char* p = text; *p && n < max; ) {
            if (*p == ' ') { ++p; continue; }
            if (p[0] == '?') { wild[n] = true; bytes[n] = 0; }
            else { wild[n] = false; bytes[n] = (BYTE)strtol(std::string(p, 2).c_str(), nullptr, 16); }
            ++n; p += 2;
        }
        return n;
    }

    static void Setup(Group& g) {
        if (g.support != 0) return;
        g.support = -1;
        BYTE* base = (BYTE*)GetModuleHandleW(nullptr);
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt);
        const char* lastPattern = nullptr;
        BYTE* lastAt = nullptr;
        for (int k = 0; k < g.count; ++k) {
            Site& site = g.sites[k];
            const char* secName = site.section ? site.section : ".text";
            BYTE* at = nullptr;
            if (lastPattern && strcmp(lastPattern, site.pattern) == 0) {
                at = lastAt;   // même motif que l'endroit précédent : déjà trouvé
            } else {
                BYTE* lo = nullptr; size_t size = 0;
                for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i)
                    if (strncmp((const char*)sec[i].Name, secName, 8) == 0) { lo = base + sec[i].VirtualAddress; size = sec[i].Misc.VirtualSize; }
                if (!lo) { Log("patch %s: section %s not found", g.name, secName); return; }
                BYTE bytes[96]; bool wild[96];
                int n = Parse(site.pattern, bytes, wild, 96);
                int found = 0;
                for (size_t i = 0; i + n <= size; ++i) {
                    if (lo[i] != bytes[0]) continue;
                    int j = 1;
                    while (j < n && (wild[j] || lo[i + j] == bytes[j])) ++j;
                    if (j == n) { at = lo + i; ++found; }
                }
                if (found != 1) { Log("patch %s: place %d not found (%d matches), game update?", g.name, k + 1, found); return; }
                lastPattern = site.pattern; lastAt = at;
            }
            if (site.follow) {
                int32_t disp; memcpy(&disp, at + site.follow, 4);
                site.addr = at + site.follow + 4 + disp + site.offset;
            } else {
                site.addr = at + site.offset;
            }
            bool w[80];
            site.len = Parse(site.bytes, site.fresh, w, 80);
            if (site.expect) {
                BYTE want[80];
                int n = Parse(site.expect, want, w, 80);
                if (memcmp(site.addr, want, n) != 0) { Log("patch %s: place %d has unexpected bytes, game update?", g.name, k + 1); return; }
            }
            memcpy(site.saved, site.addr, site.len);
        }
        g.support = 1;
    }

    static void SaveConfig() {
        FILE* f = _wfopen((g_dir + L"\\ScrapDeck.cfg").c_str(), L"w");
        if (!f) return;
        for (Group& g : groups) if (g.persist && g.on) fprintf(f, "%s\n", g.name);
        fclose(f);
    }

    static Group* Find(const char* name) {
        for (Group& g : groups) if (strcmp(g.name, name) == 0) return &g;
        return nullptr;
    }

    static bool Set(Group& g, bool on) {
        Setup(g);
        if (g.support != 1) return false;
        if (g.on == on) return true;
        for (int k = 0; k < g.count; ++k) {
            Site& site = g.sites[k];
            DWORD old;
            if (!VirtualProtect(site.addr, site.len, PAGE_EXECUTE_READWRITE, &old)) { Log("patch %s: cannot change the game code", g.name); return false; }
            memcpy(site.addr, on ? site.fresh : site.saved, site.len);
            VirtualProtect(site.addr, site.len, old, &old);
            FlushInstructionCache(GetCurrentProcess(), site.addr, site.len);
        }
        g.on = on;
        Log("patch %s: %s", g.name, on ? "on" : "off");
        return true;
    }

    // Au lancement du jeu : remet les groupes notés dans ScrapDeck.cfg
    static void LoadConfig() {
        std::string text;
        if (!ReadWholeFile(g_dir + L"\\ScrapDeck.cfg", text)) return;
        size_t pos = 0;
        while (pos < text.size()) {
            size_t end = text.find('\n', pos);
            if (end == std::string::npos) end = text.size();
            std::string name = text.substr(pos, end - pos);
            pos = end + 1;
            while (!name.empty() && (name.back() == '\r' || name.back() == ' ')) name.pop_back();
            Group* g = name.empty() ? nullptr : Find(name.c_str());
            if (g && g->persist) Set(*g, true);
        }
    }
}

// Lua : état = SD_NATIVE_PATCH( nom [, on] )   → "on", "off" ou "unsupported"
// Sans 2e argument : donne seulement l'état.
static int L_NativePatch(lua_State* L) {
    const char* name = lua.tolstring(L, 1, nullptr);
    patch::Group* g = name ? patch::Find(name) : nullptr;
    if (!g) { lua.pushstring(L, "unsupported"); return 1; }
    if (lua.gettop(L) >= 2 && lua.type(L, 2) != LUA_TNIL) {
        bool on = lua.toboolean(L, 2) != 0;
        if (patch::Set(*g, on) && g->persist) patch::SaveConfig();
    } else {
        patch::Setup(*g);
    }
    lua.pushstring(L, g->support != 1 ? "unsupported" : g->on ? "on" : "off");
    return 1;
}

// Lua : valeur = SD_NATIVE_SETTING( clé [, valeur] )
// Petits réglages retenus d'un lancement du jeu à l'autre (ex. vitesses du No clip), une ligne
// « clé=valeur » par réglage dans DLLModules/ScrapDeck.settings. Avec une valeur : l'enregistre (texte,
// sans retour à la ligne ; "" l'efface). Renvoie la valeur enregistrée, ou nil.
namespace settings {
    static std::vector<std::pair<std::string, std::string>> items;
    static bool loaded = false;
    static void Load() {
        if (loaded) return;
        loaded = true;
        std::string text;
        if (!ReadWholeFile(g_dir + L"\\ScrapDeck.settings", text)) return;
        size_t pos = 0;
        while (pos < text.size()) {
            size_t end = text.find('\n', pos);
            if (end == std::string::npos) end = text.size();
            std::string line = text.substr(pos, end - pos);
            pos = end + 1;
            while (!line.empty() && (line.back() == '\r' || line.back() == ' ')) line.pop_back();
            size_t eq = line.find('=');
            if (eq != std::string::npos && eq > 0) items.push_back({ line.substr(0, eq), line.substr(eq + 1) });
        }
    }
    static void Save() {
        FILE* f = _wfopen((g_dir + L"\\ScrapDeck.settings").c_str(), L"w");
        if (!f) return;
        for (auto& it : items) fprintf(f, "%s=%s\n", it.first.c_str(), it.second.c_str());
        fclose(f);
    }
}

static int L_NativeSetting(lua_State* L) {
    const char* key = lua.tolstring(L, 1, nullptr);
    if (!key || !*key || strchr(key, '=') || strchr(key, '\n')) return 0;   // nil
    settings::Load();
    auto& items = settings::items;
    auto found = items.end();
    for (auto it = items.begin(); it != items.end(); ++it) if (it->first == key) { found = it; break; }
    if (lua.gettop(L) >= 2 && lua.type(L, 2) != LUA_TNIL) {
        size_t n = 0;
        const char* v = lua.tolstring(L, 2, &n);
        std::string value = v ? std::string(v, n) : std::string();
        if (value.find('\n') != std::string::npos || value.find('\r') != std::string::npos) return 0;   // nil
        if (value.empty()) { if (found != items.end()) items.erase(found); found = items.end(); }
        else if (found != items.end()) found->second = value;
        else { items.push_back({ key, value }); found = items.end() - 1; }
        settings::Save();
    }
    if (found == items.end()) return 0;   // nil
    lua.pushstring(L, found->second.c_str());
    return 1;
}

// ---------------------------------------------------------------------------
// Achievement manager : les succès Steam du joueur, lus et changés directement par Steam (steam_api64.dll,
// déjà chargée par le jeu). Ordres de l'application (traités ici, même dans le menu du jeu) :
//   ach get <clé> ...          -> "<clé>=1:<date unix> <clé>=0 ..." (clé inconnue : "<clé>=?")
//   ach stat i:<nom> f:<nom> … -> "<nom>=<valeur> ..." (i = entier, f = décimal ; inconnue : "<nom>=?")
//   ach set <clé> / ach clear <clé> -> obtient / retire le succès sur le profil Steam (et l'enregistre)
//   ach patch [on|off]         -> succès réactivés malgré les fichiers modifiés (groupe "achievements")
//   ach icon <clé>             -> "<largeur> <hauteur> <pixels RGBA en base64>" (image du succès, en couleur s'il
//                                 est obtenu, grise sinon), ou "0" si Steam ne l'a pas encore chargée (redemander)
// Les clés et les statistiques sont celles des fichiers du jeu (Data/Achievements), lues par l'application.
// ---------------------------------------------------------------------------
namespace ach {
    typedef void* (*FnUserStats)();
    typedef bool (*FnGetAch)(void*, const char*, bool*, uint32_t*);
    typedef bool (*FnName)(void*, const char*);
    typedef bool (*FnStore)(void*);
    typedef bool (*FnStatI)(void*, const char*, int32_t*);
    typedef bool (*FnStatF)(void*, const char*, float*);
    static FnUserStats userStats; static FnGetAch getAch; static FnName setAch, clearAch;
    static FnStore store; static FnStatI statI; static FnStatF statF;
    typedef int (*FnIcon)(void*, const char*);
    typedef void* (*FnUtils)();
    typedef bool (*FnImgSize)(void*, int, uint32_t*, uint32_t*);
    typedef bool (*FnImgRGBA)(void*, int, uint8_t*, int);
    static FnIcon getIcon; static FnUtils utils; static FnImgSize imgSize; static FnImgRGBA imgRGBA;

    // L'interface « statistiques » de Steam, ou nullptr si Steam n'est pas là
    static void* Stats() {
        static bool loaded = false;
        if (!loaded) {
            HMODULE m = GetModuleHandleW(L"steam_api64.dll");
            if (!m) return nullptr;
            userStats = (FnUserStats)GetProcAddress(m, "SteamAPI_SteamUserStats_v012");
            getAch = (FnGetAch)GetProcAddress(m, "SteamAPI_ISteamUserStats_GetAchievementAndUnlockTime");
            setAch = (FnName)GetProcAddress(m, "SteamAPI_ISteamUserStats_SetAchievement");
            clearAch = (FnName)GetProcAddress(m, "SteamAPI_ISteamUserStats_ClearAchievement");
            store = (FnStore)GetProcAddress(m, "SteamAPI_ISteamUserStats_StoreStats");
            statI = (FnStatI)GetProcAddress(m, "SteamAPI_ISteamUserStats_GetStatInt32");
            statF = (FnStatF)GetProcAddress(m, "SteamAPI_ISteamUserStats_GetStatFloat");
            getIcon = (FnIcon)GetProcAddress(m, "SteamAPI_ISteamUserStats_GetAchievementIcon");
            utils = (FnUtils)GetProcAddress(m, "SteamAPI_SteamUtils_v010");
            imgSize = (FnImgSize)GetProcAddress(m, "SteamAPI_ISteamUtils_GetImageSize");
            imgRGBA = (FnImgRGBA)GetProcAddress(m, "SteamAPI_ISteamUtils_GetImageRGBA");
            loaded = true;
            if (!userStats || !getAch || !setAch || !clearAch || !store || !statI || !statF)
                Log("ach: some Steam functions are missing (Steam update?)");
        }
        if (!userStats || !getAch || !setAch || !clearAch || !store || !statI || !statF) return nullptr;
        return userStats();
    }

    static std::string Base64(const uint8_t* data, size_t n) {
        static const char* T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        std::string out;
        out.reserve((n + 2) / 3 * 4);
        for (size_t i = 0; i < n; i += 3) {
            uint32_t v = data[i] << 16 | (i + 1 < n ? data[i + 1] << 8 : 0) | (i + 2 < n ? data[i + 2] : 0);
            out += T[v >> 18 & 63]; out += T[v >> 12 & 63];
            out += i + 1 < n ? T[v >> 6 & 63] : '=';
            out += i + 2 < n ? T[v & 63] : '=';
        }
        return out;
    }

    static bool ValidKey(const std::string& k) {
        if (k.empty() || k.size() > 80) return false;
        for (char c : k) if (!isalnum((unsigned char)c) && c != '_') return false;
        return true;
    }

    static std::vector<std::string> Words(const std::string& text) {
        std::vector<std::string> out;
        size_t pos = 0;
        while (pos < text.size()) {
            size_t end = text.find(' ', pos);
            if (end == std::string::npos) end = text.size();
            if (end > pos) out.push_back(text.substr(pos, end - pos));
            pos = end + 1;
        }
        return out;
    }

    static void Handle(int conn, const std::string& id, const std::string& rest) {
        std::vector<std::string> w = Words(rest);
        if (w.empty()) { SendLine(conn, id + " err usage: ach get|stat|set|clear|patch"); return; }
        if (w[0] == "patch") {
            patch::Group* g = patch::Find("achievements");
            if (w.size() >= 2) {
                bool on = w[1] == "on";
                if (patch::Set(*g, on)) patch::SaveConfig();
            } else {
                patch::Setup(*g);
            }
            SendLine(conn, id + " ok " + (g->support != 1 ? "unsupported" : g->on ? "on" : "off"));
            return;
        }
        void* st = Stats();
        if (!st) { SendLine(conn, id + " err Steam is not available (is the game started from Steam?)"); return; }
        std::string out;
        if (w[0] == "get") {
            for (size_t i = 1; i < w.size(); ++i) {
                if (!ValidKey(w[i])) continue;
                bool done = false; uint32_t when = 0;
                if (!out.empty()) out += ' ';
                if (getAch(st, w[i].c_str(), &done, &when)) out += w[i] + "=" + (done ? "1:" + std::to_string(when) : "0");
                else out += w[i] + "=?";
            }
            SendLine(conn, id + " ok " + out);
            return;
        }
        if (w[0] == "stat") {
            for (size_t i = 1; i < w.size(); ++i) {
                std::string kind = w[i].substr(0, 2), name = w[i].size() > 2 ? w[i].substr(2) : "";
                if ((kind != "i:" && kind != "f:") || !ValidKey(name)) continue;
                if (!out.empty()) out += ' ';
                char buf[64] = "?";
                if (kind == "i:") { int32_t v = 0; if (statI(st, name.c_str(), &v)) snprintf(buf, sizeof buf, "%d", v); }
                else { float v = 0; if (statF(st, name.c_str(), &v)) snprintf(buf, sizeof buf, "%.2f", v); }
                out += name + "=" + buf;
            }
            SendLine(conn, id + " ok " + out);
            return;
        }
        if (w[0] == "icon" && w.size() == 2 && ValidKey(w[1])) {
            void* ut = utils ? utils() : nullptr;
            if (!getIcon || !ut || !imgSize || !imgRGBA) { SendLine(conn, id + " err Steam images are not available"); return; }
            int handle = getIcon(st, w[1].c_str());
            uint32_t iw = 0, ih = 0;
            if (handle == 0 || !imgSize(ut, handle, &iw, &ih) || iw == 0 || ih == 0 || iw > 512 || ih > 512) {
                SendLine(conn, id + " ok 0");   // pas encore chargée par Steam
                return;
            }
            std::vector<uint8_t> pixels((size_t)iw * ih * 4);
            if (!imgRGBA(ut, handle, pixels.data(), (int)pixels.size())) { SendLine(conn, id + " ok 0"); return; }
            SendLine(conn, id + " ok " + std::to_string(iw) + " " + std::to_string(ih) + " " + Base64(pixels.data(), pixels.size()));
            return;
        }
        if ((w[0] == "set" || w[0] == "clear") && w.size() == 2 && ValidKey(w[1])) {
            bool ok = w[0] == "set" ? setAch(st, w[1].c_str()) : clearAch(st, w[1].c_str());
            if (!ok) { SendLine(conn, id + " err Steam refused (unknown achievement?)"); return; }
            bool stored = store(st);
            Log("ach: %s %s (stored: %s)", w[0].c_str(), w[1].c_str(), stored ? "yes" : "no");
            SendLine(conn, id + " ok " + w[1] + (w[0] == "set" ? " unlocked" : " locked") + (stored ? "" : " (not saved to Steam yet)"));
            return;
        }
        SendLine(conn, id + " err usage: ach get|stat|set|clear|patch");
    }
}

// ---------------------------------------------------------------------------
// Custom paint swatch (fonction « mémoire », lot 3)
//
// Les 40 couleurs du pistolet à peinture sont une table constante du jeu (4 octets R, G, B, A chacune,
// de EEEEEE à 472800). L'outil y lit la couleur quand on choisit une case, et c'est cette couleur
// (pas le numéro de la case) qui part au serveur : le serveur ne vérifie pas qu'elle est dans la table.
// On remplace la dernière case (en bas à droite) par la couleur choisie ; éteint, on remet l'originale.
// La table est retrouvée par ses premières couleurs et doit être unique.
// ---------------------------------------------------------------------------
namespace swatch {
    static const int SLOT = 39;           // dernière case : 4e ligne, 10e colonne
    static BYTE* table = nullptr;
    static BYTE saved[4];
    static int support = 0;               // 0 = pas encore cherché, 1 = prêt, -1 = non pris en charge

    static void Setup() {
        if (support != 0) return;
        support = -1;
        static const BYTE head[] = { 0xee, 0xee, 0xee, 0xff, 0xf5, 0xf0, 0x71, 0xff, 0xcb, 0xf6, 0x6f, 0xff,
                                     0x68, 0xff, 0x88, 0xff, 0x7e, 0xed, 0xed, 0xff, 0x4c, 0x6f, 0xe3, 0xff };
        BYTE* base = (BYTE*)GetModuleHandleW(nullptr);
        auto nt = (IMAGE_NT_HEADERS*)(base + ((IMAGE_DOS_HEADER*)base)->e_lfanew);
        auto sec = IMAGE_FIRST_SECTION(nt);
        int found = 0;
        for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i) {
            if (memcmp(sec[i].Name, ".rdata", 7) != 0) continue;
            BYTE* lo = base + sec[i].VirtualAddress;
            size_t size = sec[i].Misc.VirtualSize;
            for (size_t k = 0; k + 160 <= size; k += 4)
                if (lo[k] == 0xee && memcmp(lo + k, head, sizeof head) == 0) {
                    // Les 40 couleurs doivent toutes être opaques
                    bool ok = true;
                    for (int c = 0; c < 40 && ok; ++c) ok = lo[k + c * 4 + 3] == 0xff;
                    if (ok) { table = lo + k; ++found; }
                }
        }
        if (found != 1) { Log("swatch: paint palette not found (%d matches), game update?", found); table = nullptr; return; }
        memcpy(saved, table + SLOT * 4, 4);
        support = 1;
        Log("swatch: paint palette at %p", (void*)table);
    }

    static bool Write(const BYTE* rgba) {
        DWORD old;
        BYTE* slot = table + SLOT * 4;
        if (!VirtualProtect(slot, 4, PAGE_READWRITE, &old)) { Log("swatch: cannot change the palette"); return false; }
        memcpy(slot, rgba, 4);
        VirtualProtect(slot, 4, old, &old);
        return true;
    }
}

// Lua : ok = SD_NATIVE_SWATCH( r, g, b )   (0-255)   ou   SD_NATIVE_SWATCH()   pour remettre l'originale
static int L_NativeSwatch(lua_State* L) {
    swatch::Setup();
    bool ok = false;
    if (swatch::support == 1) {
        if (lua.gettop(L) >= 3) {
            BYTE rgba[4];
            for (int i = 0; i < 3; ++i) {
                double v = lua.tonumber(L, 1 + i);
                rgba[i] = (BYTE)(v < 0 ? 0 : v > 255 ? 255 : v);
            }
            rgba[3] = 0xff;
            ok = swatch::Write(rgba);
            if (ok) Log("swatch: last swatch = %02x%02x%02x", rgba[0], rgba[1], rgba[2]);
        } else {
            ok = swatch::Write(swatch::saved);
            if (ok) Log("swatch: last swatch restored");
        }
    }
    lua.pushboolean(L, ok ? 1 : 0);
    return 1;
}

static std::vector<std::wstring> ListLuaFiles() {
    std::vector<std::wstring> names;
    WIN32_FIND_DATAW fd;
    std::wstring pattern = g_dir + L"\\ScrapDeck\\*.lua";
    HANDLE h = FindFirstFileW(pattern.c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) {
        Log("cannot list %s (Windows error %lu)", ToUtf8(pattern).c_str(), GetLastError());
        return names;
    }
    do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) names.push_back(fd.cFileName);
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    // Ordre alphabétique : _core.lua passe en premier
    std::sort(names.begin(), names.end());
    return names;
}

// Charge un morceau de Lua, lui donne l'environnement situé à l'index envIdx, et l'exécute
static void RunChunk(lua_State* L, int envIdx, const std::string& code, const std::string& chunkName) {
    int top = lua.gettop(L);
    if (lua.loadbufferx(L, code.data(), code.size(), chunkName.c_str(), "t") != 0) {
        const char* err = lua.tolstring(L, -1, nullptr);
        Log("load error in %s: %s", chunkName.c_str(), err ? err : "?");
        lua.settop(L, top);
        return;
    }
    lua.pushvalue(L, envIdx);
    lua.setfenv(L, -2);
    if (lua.pcall(L, 0, 0, 0) != 0) {
        const char* err = lua.tolstring(L, -1, nullptr);
        Log("run error in %s: %s", chunkName.c_str(), err ? err : "?");
    }
    lua.settop(L, top);
}

// Lua : texte = SD_NATIVE_BLUEPRINT()  → le blueprint posé par ScrapDeck dans DLLModules
// (ScrapDeck.blueprint.json, copié par l'application pour le faire apparaître en jeu), ou nil
static int L_NativeBlueprint(lua_State* L) {
    std::string text;
    if (!ReadWholeFile(g_dir + L"\\ScrapDeck.blueprint.json", text) || text.empty()) return 0;
    if (text.size() >= 3 && (unsigned char)text[0] == 0xEF && (unsigned char)text[1] == 0xBB && (unsigned char)text[2] == 0xBF) text.erase(0, 3);
    lua.pushstring(L, text.c_str());   // (un JSON ne contient pas d'octet nul)
    return 1;
}

// Lua : SD_NATIVE_EXPORT( texte ) → écrit DLLModules/ScrapDeck.export.json (une création exportée par le jeu,
// que ScrapDeck retourne en miroir). Renvoie true si c'est écrit.
static int L_NativeExport(lua_State* L) {
    size_t n = 0;
    const char* s = lua.tolstring(L, 1, &n);
    bool ok = false;
    if (s) {
        FILE* f = _wfopen((g_dir + L"\\ScrapDeck.export.json").c_str(), L"wb");
        if (f) { ok = fwrite(s, 1, n, f) == n; fclose(f); }
    }
    lua.pushboolean(L, ok ? 1 : 0);
    return 1;
}

// Appelée en mode protégé avec, en argument 1, la fonction que le jeu va lancer.
// Renvoie une chaîne qui dit ce qui s'est passé.
static int L_Probe(lua_State* L) {
    lua.getfenv(L, 1);                                     // 2 : environnement de la fonction
    if (lua.type(L, 2) != LUA_TTABLE) { lua.pushstring(L, "noenv"); return 1; }
    // Classes de jeu reconnues. Les variantes du Créatif (CreativeTerrainGame…) partagent les
    // fonctions de CreativeGame, donc la comparaison avec CreativeGame suffit.
    static const char* GAME_CLASSES[] = { "SurvivalGame", "CreativeGame", "ChallengeGame" };
    const char* trigger = nullptr;
    const char* gameClass = nullptr;
    for (const char* name : GAME_CLASSES) {
        lua.settop(L, 2);
        lua.getfield(L, 2, name);                          // 3
        if (lua.type(L, 3) != LUA_TTABLE) continue;
        lua.getfield(L, 3, "client_onCreate");             // 4
        if (lua.rawequal(L, 1, 4)) trigger = "client_onCreate";
        lua.settop(L, 3);
        if (!trigger) {
            lua.getfield(L, 3, "client_onUpdate");         // 4
            if (lua.rawequal(L, 1, 4)) trigger = "client_onUpdate";
            lua.settop(L, 3);
        }
        if (trigger) { gameClass = name; break; }
    }
    if (!trigger) { lua.settop(L, 2); lua.pushstring(L, "nomatch"); return 1; }

    lua.getfield(L, 2, "SD_LOADED");                    // 4
    bool already = lua.toboolean(L, 4) != 0;
    lua.settop(L, 3);
    if (already) { lua.pushstring(L, "already"); return 1; }

    // Sans fichier Lua, on ne fait rien et on réessaiera plus tard (au prochain client_onUpdate)
    std::vector<std::wstring> files = ListLuaFiles();
    if (files.empty()) {
        static int misses = 0;
        if (misses++ < 5) Log("no .lua file found in DLLModules\\ScrapDeck, will retry");
        lua.pushstring(L, "nofiles");
        return 1;
    }

    Log("%s found (%s), loading Lua files", gameClass, trigger);

    // Marqueur + fonctions natives dans l'environnement de SurvivalGame
    lua.pushboolean(L, 1);
    lua.setfield(L, 2, "SD_LOADED");
    lua.pushcclosure(L, L_NativeLog, 0);
    lua.setfield(L, 2, "SD_NATIVE_LOG");
    lua.pushcclosure(L, L_NativeClock, 0);
    lua.setfield(L, 2, "SD_NATIVE_CLOCK");
    lua.pushcclosure(L, L_NativeRearm, 0);
    lua.setfield(L, 2, "SD_NATIVE_REARM");
    lua.pushcclosure(L, L_NativePoll, 0);
    lua.setfield(L, 2, "SD_NATIVE_POLL");
    lua.pushcclosure(L, L_NativeReply, 0);
    lua.setfield(L, 2, "SD_NATIVE_REPLY");
    lua.pushcclosure(L, L_NativeNoclip, 0);
    lua.setfield(L, 2, "SD_NATIVE_NOCLIP");
    lua.pushcclosure(L, L_NativeBedrock, 0);
    lua.setfield(L, 2, "SD_NATIVE_BEDROCK");
    lua.pushcclosure(L, L_NativePatch, 0);
    lua.setfield(L, 2, "SD_NATIVE_PATCH");
    lua.pushcclosure(L, L_NativeSwatch, 0);
    lua.setfield(L, 2, "SD_NATIVE_SWATCH");
    lua.pushcclosure(L, L_NativeSetting, 0);
    lua.setfield(L, 2, "SD_NATIVE_SETTING");
    lua.pushcclosure(L, L_NativeBlueprint, 0);
    lua.setfield(L, 2, "SD_NATIVE_BLUEPRINT");
    lua.pushcclosure(L, L_NativeExport, 0);
    lua.setfield(L, 2, "SD_NATIVE_EXPORT");
    lua.pushstring(L, trigger);
    lua.setfield(L, 2, "SD_TRIGGER");
    lua.pushstring(L, gameClass);
    lua.setfield(L, 2, "SD_GAME_CLASS");

    for (const std::wstring& f : files) {
        std::string code;
        std::string name = "=ScrapDeck/" + ToUtf8(f);
        if (!ReadWholeFile(g_dir + L"\\ScrapDeck\\" + f, code)) { Log("cannot read %s", name.c_str()); continue; }
        Log("loading %s", name.c_str() + 1);
        RunChunk(L, 2, code, name);
    }
    RunChunk(L, 2, "if SD and SD.start then SD.start() end", "=ScrapDeck/start");

    lua.pushstring(L, "installed");
    return 1;
}

// ---------------------------------------------------------------------------
// Nos remplaçants de lua_pcall / lua_call
// ---------------------------------------------------------------------------
static DWORD g_tlsBusy = TLS_OUT_OF_INDEXES;      // évite qu'on se rappelle nous-mêmes
static ULONGLONG g_lastClear = 0;
static volatile LONG g_hitsPcall = 0, g_hitsCall = 0, g_probes = 0;
static volatile LONG g_statsLogged = 0;
static ULONGLONG g_startTick = 0;

static void MaybeProbe(lua_State* L, int nargs) {
    if (g_tlsBusy == TLS_OUT_OF_INDEXES || TlsGetValue(g_tlsBusy)) return;

    int top = lua.gettop(L);
    int fidx = top - nargs;
    if (fidx < 1 || lua.type(L, fidx) != LUA_TFUNCTION) return;
    const void* p = lua.topointer(L, fidx);

    // On n'examine chaque fonction qu'une fois. La liste est vidée toutes les 10 s
    // pour repérer une nouvelle partie chargée plus tard.
    bool fresh;
    AcquireSRWLockExclusive(&g_setLock);
    ULONGLONG now = GetTickCount64();
    if (now - g_lastClear > 10000 || g_seen->size() > 200000) { g_seen->clear(); g_lastClear = now; }
    fresh = g_seen->insert(p).second;
    ReleaseSRWLockExclusive(&g_setLock);

    if (!g_statsLogged && now - g_startTick > 60000 && InterlockedExchange(&g_statsLogged, 1) == 0)
        Log("stats after 60 s: lua_pcall hits %ld, lua_call hits %ld, functions examined %ld", g_hitsPcall, g_hitsCall, g_probes);

    if (!fresh) return;
    InterlockedIncrement(&g_probes);

    TlsSetValue(g_tlsBusy, (LPVOID)1);
    if (lua.checkstack(L, 4)) {
        lua.pushcclosure(L, L_Probe, 0);
        lua.pushvalue(L, fidx);
        int r = lua.pcall(L, 1, 1, 0);
        const char* s = lua.tolstring(L, -1, nullptr);
        if (r != 0) Log("probe error: %s", s ? s : "?");
        else if (s && strcmp(s, "already") == 0) {
            // Rebranché pendant une pause (plus de tick 3 s) mais c'est la même partie : on se débranche
            InterlockedExchange64(&g_lastPoll, (LONG64)GetTickCount64());
            SetHooks(false);
        }
        else if (s && strcmp(s, "installed") == 0) {
            Log("Lua files loaded");
            // Plus besoin d'être branché tant que la partie est ouverte
            SetHooks(false);
            Log("hooks removed (import table restored) until the world closes");
        }
    }
    lua.settop(L, top);
    TlsSetValue(g_tlsBusy, (LPVOID)0);
}

static int HookPcall(lua_State* L, int nargs, int nresults, int errfunc) {
    if (InterlockedIncrement(&g_hitsPcall) == 1) Log("first lua_pcall seen");
    MaybeProbe(L, nargs);
    return lua.pcall(L, nargs, nresults, errfunc);
}

static void HookCall(lua_State* L, int nargs, int nresults) {
    if (InterlockedIncrement(&g_hitsCall) == 1) Log("first lua_call seen");
    MaybeProbe(L, nargs);
    lua.call(L, nargs, nresults);
}

// ---------------------------------------------------------------------------
// Remplacement dans la table d'imports de ScrapMechanic.exe
// ---------------------------------------------------------------------------
static bool PatchImport(HMODULE exe, const char* dllName, const char* funcName, void* replacement, void** original, ULONG_PTR** slotOut) {
    auto base = (BYTE*)exe;
    auto dos = (IMAGE_DOS_HEADER*)base;
    auto nt = (IMAGE_NT_HEADERS*)(base + dos->e_lfanew);
    auto& dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
    if (!dir.VirtualAddress) return false;
    for (auto imp = (IMAGE_IMPORT_DESCRIPTOR*)(base + dir.VirtualAddress); imp->Name; ++imp) {
        if (_stricmp((const char*)(base + imp->Name), dllName) != 0) continue;
        auto names = (IMAGE_THUNK_DATA*)(base + (imp->OriginalFirstThunk ? imp->OriginalFirstThunk : imp->FirstThunk));
        auto slots = (IMAGE_THUNK_DATA*)(base + imp->FirstThunk);
        for (; names->u1.AddressOfData; ++names, ++slots) {
            if (IMAGE_SNAP_BY_ORDINAL(names->u1.Ordinal)) continue;
            auto byName = (IMAGE_IMPORT_BY_NAME*)(base + names->u1.AddressOfData);
            if (strcmp((const char*)byName->Name, funcName) != 0) continue;
            DWORD old;
            if (!VirtualProtect(&slots->u1.Function, sizeof(void*), PAGE_READWRITE, &old)) return false;
            *original = (void*)slots->u1.Function;
            slots->u1.Function = (ULONG_PTR)replacement;
            VirtualProtect(&slots->u1.Function, sizeof(void*), old, &old);
            *slotOut = (ULONG_PTR*)&slots->u1.Function;
            return true;
        }
    }
    return false;
}

template <typename T>
static bool Resolve(HMODULE m, const char* name, T& out) {
    out = (T)GetProcAddress(m, name);
    if (!out) Log("missing function in lua51.dll: %s", name);
    return out != nullptr;
}

static void Init(HMODULE self) {
    wchar_t path[MAX_PATH];
    GetModuleFileNameW(self, path, MAX_PATH);
    g_dir = path;
    g_dir = g_dir.substr(0, g_dir.find_last_of(L"\\/"));
    g_log = _wfopen((g_dir + L"\\ScrapDeck.log").c_str(), L"w");
    Log("ScrapDeck connector %s", CONNECTOR_VERSION);

    patch::LoadConfig();

    g_startTick = GetTickCount64();
    g_lastClear = g_startTick;
    g_seen = new std::unordered_set<const void*>();
    g_seen->reserve(8192);
    g_tlsBusy = TlsAlloc();

    HMODULE lj = GetModuleHandleW(L"lua51.dll");
    if (!lj) { Log("lua51.dll is not loaded, doing nothing"); return; }

    bool ok = true;
    ok &= Resolve(lj, "lua_gettop", lua.gettop);
    ok &= Resolve(lj, "lua_settop", lua.settop);
    ok &= Resolve(lj, "lua_type", lua.type);
    ok &= Resolve(lj, "lua_topointer", lua.topointer);
    ok &= Resolve(lj, "lua_pushvalue", lua.pushvalue);
    ok &= Resolve(lj, "lua_pushcclosure", lua.pushcclosure);
    ok &= Resolve(lj, "lua_getfenv", lua.getfenv);
    ok &= Resolve(lj, "lua_setfenv", lua.setfenv);
    ok &= Resolve(lj, "lua_getfield", lua.getfield);
    ok &= Resolve(lj, "lua_setfield", lua.setfield);
    ok &= Resolve(lj, "lua_rawequal", lua.rawequal);
    ok &= Resolve(lj, "lua_tolstring", lua.tolstring);
    ok &= Resolve(lj, "lua_pushstring", lua.pushstring);
    ok &= Resolve(lj, "lua_pushnumber", lua.pushnumber);
    ok &= Resolve(lj, "lua_pushboolean", lua.pushboolean);
    ok &= Resolve(lj, "lua_toboolean", lua.toboolean);
    ok &= Resolve(lj, "lua_tonumber", lua.tonumber);
    ok &= Resolve(lj, "lua_checkstack", lua.checkstack);
    ok &= Resolve(lj, "luaL_loadbufferx", lua.loadbufferx);
    if (!ok) { Log("doing nothing"); return; }

    HMODULE exe = GetModuleHandleW(nullptr);
    void* origPcall = nullptr;
    void* origCall = nullptr;
    // Les vraies fonctions doivent être connues avant que nos remplaçants puissent servir
    lua.pcall = (fn_lua_pcall)GetProcAddress(lj, "lua_pcall");
    lua.call = (fn_lua_call)GetProcAddress(lj, "lua_call");
    bool p1 = PatchImport(exe, "lua51.dll", "lua_pcall", (void*)HookPcall, &origPcall, &g_slotPcall);
    if (p1) lua.pcall = (fn_lua_pcall)origPcall;
    bool p2 = PatchImport(exe, "lua51.dll", "lua_call", (void*)HookCall, &origCall, &g_slotCall);
    if (p2) lua.call = (fn_lua_call)origCall;
    if (p1 || p2) InterlockedExchange(&g_hooked, 1);
    Log("hook lua_pcall: %s, hook lua_call: %s", p1 ? "ok" : "FAILED", p2 ? "ok" : "FAILED");

    // Réseau local pour ScrapDeck (le fil démarre vraiment une fois la DLL chargée)
    HANDLE t = CreateThread(nullptr, 0, NetThread, nullptr, 0, nullptr);
    if (t) CloseHandle(t);

    // Raccourcis clavier
    t = CreateThread(nullptr, 0, KeyThread, nullptr, 0, nullptr);
    if (t) CloseHandle(t);
}

BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(inst);
        Init(inst);
    }
    return TRUE;
}

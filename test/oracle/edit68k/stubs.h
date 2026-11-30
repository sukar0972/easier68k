// Stubs that let Edit68K's assembler sources build as a native test oracle.
#pragma once
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>
#include <cctype>
#include <strings.h>
#include <string>
#include <vector>
#include <stack>
using namespace std;

struct AnsiString {
  std::string s;
  AnsiString() {}
  AnsiString(const char *c) : s(c ? c : "") {}
  AnsiString(const std::string &x) : s(x) {}
  AnsiString(char c) : s(1, c) {}
  AnsiString(int v) : s(std::to_string(v)) {}
  const char *c_str() const { return s.c_str(); }
  AnsiString operator+(const AnsiString &o) const { return AnsiString(s + o.s); }
  AnsiString operator+(const char *o) const { return AnsiString(s + o); }
  AnsiString &operator+=(const AnsiString &o) { s += o.s; return *this; }
  AnsiString &operator+=(char c) { s += c; return *this; }
  bool operator==(const AnsiString &o) const { return s == o.s; }
  bool operator==(const char *o) const { return s == o; }
  AnsiString UpperCase() const { std::string r = s; for (auto &c : r) c = toupper((unsigned char)c); return r; }
  int AnsiCompareIC(const AnsiString &o) const { return strcasecmp(s.c_str(), o.s.c_str()); }
  static AnsiString IntToHex(int v, int digits) { char b[32]; snprintf(b, sizeof b, "%0*X", digits, (unsigned)v); return AnsiString(b); }
  const char *sprintf(const char *fmt, ...) { char b[1024]; va_list a; va_start(a, fmt); vsnprintf(b, sizeof b, fmt, a); va_end(a); s = b; return s.c_str(); }
};
inline AnsiString operator+(const char *a, const AnsiString &b) { return AnsiString(std::string(a) + b.s); }
typedef AnsiString String;

typedef int TColor;
enum { clBlack, clOlive, clGreen, clBlue, clPurple, clMaroon, clRed, clTeal, clWhite };
#define MB_OK 0
#define stricmp strcasecmp
#define strcmpi strcasecmp
#define strnicmp strncasecmp
inline char *itoa(int v, char *b, int base) { snprintf(b, 16, base == 16 ? "%x" : "%d", v); return b; }
inline AnsiString IntToStr(int v) { return AnsiString(v); }
inline int StrToInt(const AnsiString &s) { return (int)strtol(s.c_str(), 0, 0); }
inline AnsiString ChangeFileExt(const AnsiString &f, const char *ext) { std::string s = f.s; size_t d = s.rfind('.'); if (d != std::string::npos) s = s.substr(0, d); return AnsiString(s + ext); }
inline AnsiString ExpandFileName(const AnsiString &f) { return f; }
inline AnsiString ExtractFileName(const AnsiString &f) { return f; }
inline int Now() { return 0; }
inline AnsiString DateTimeToStr(int) { return AnsiString("(date)"); }
inline void ShowMessage(const AnsiString &) {}

extern vector<string> asmMessages;
struct SubItems_ { void Add(const AnsiString &s) { asmMessages.push_back(s.s); } };
struct TListItem { AnsiString Caption; SubItems_ *SubItems = new SubItems_; };
struct Items_ { TListItem *Add() { return new TListItem; } void Clear() {} };
struct Messages_ { int Height; bool Enabled; Items_ *Items = new Items_; };
enum tabTypes_stub { Assembly_, Fixed_ };
struct Project_ { AnsiString CurrentFile = "main.X68"; int TabType = 1; int TabSize = 4; bool Modified = false; };
struct TTextStuff { Messages_ *Messages = new Messages_; Project_ Project; void BringToFront() {} };
struct Main_ { TTextStuff *ActiveMDIChild = new TTextStuff; int MDIChildCount = 0; TTextStuff *MDIChildren[1]; void OpenFile(const AnsiString &) {} };
struct Check_ { bool Checked = true; };
struct Options_ { Check_ *chkGenList = new Check_; };
struct Label_ { AnsiString Caption; };
struct Button_ { bool Enabled; };
struct AssemblerBox_ { Label_ *lblStatus = new Label_, *lblStatus2 = new Label_; Button_ *cmdExecute = new Button_; };
struct App_ { int MessageBox(const char *, const char *, int) { return 0; } };
struct TMsgDlgButtons { TMsgDlgButtons &operator<<(int) { return *this; } };
enum { mbOK };
extern Main_ *Main; extern Options_ *Options; extern AssemblerBox_ *AssemblerBox; extern App_ *Application;
extern TTextStuff *TextStuff;
#include "asm.h"
#include "externs.h"
// The temp file is a Windows text file: "\n" takes two bytes, which is what
// ftell() and so a macro's symbol value count.
inline void winText(FILE *f, const char *s) { for (; *s; s++) { if (*s == '\n') fputc('\r', f); fputc(*s, f); } }
inline char *winGets(char *b, int n, FILE *f) { char *r = fgets(b, n, f); if (r) { size_t l = strlen(b); if (l >= 2 && b[l - 2] == '\r') { b[l - 2] = '\n'; b[l - 1] = 0; } } return r; }

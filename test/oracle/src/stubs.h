// Stubs that let Sim68K's CPU sources build as a native test oracle.
#pragma once
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>
#include <cstdint>
#include <string>
#include <vector>
using namespace std;
#define __int64 long long
#define __fastcall
typedef unsigned char byte;
#include "def.h"
#include "proto.h"

struct AnsiString {
  char buf[512];
  const char *sprintf(const char *fmt, ...) { va_list a; va_start(a, fmt); vsnprintf(buf, sizeof buf, fmt, a); va_end(a); return buf; }
};
extern vector<string> simMessages;
struct Lines_ { void Add(const char *s) { simMessages.push_back(s); } };
struct Message_ { Lines_ *Lines = new Lines_; };
struct Timer_ { bool Enabled; };
struct Edit_ { char EditText[8] = "001"; };
struct Monitor_ { int MonitorNum = 0; };
struct Form1_ {
  Message_ *Message = new Message_; Timer_ *AutoTraceTimer = new Timer_; Edit_ *regSR = new Edit_; Monitor_ *Monitor = new Monitor_;
  void SetFocus() {} void setMenuTrace() {} void setMenuActive() {} bool lineToLog() { return true; }
};
struct Hardware_ { void disable() {} void enable() {} void autoIRQoff() {} void updateIfNeeded(int) {} };
struct Log_ { void stopLogWithAnnounce() {} };
struct Mem_ { void LivePaint(int) {} };
struct SimIO_ { bool fullScreen = false; void setupWindow() {} };
struct App_ { void ProcessMessages() {} int MessageBox(const char *, const char *, int) { return 0; } };
extern Form1_ *Form1; extern Hardware_ *Hardware; extern Log_ *Log; extern Mem_ *MemoryFrm; extern SimIO_ *simIO; extern App_ *Application;
#define MB_OK 0
inline void scrshow() {}
void logw(int loc, int data, int size);

extern char buffer[256];
extern char numBuf[20];
extern int D[D_REGS], A[A_REGS];
extern int PC, OLD_PC;
extern short SR;
extern char *memory;
extern unsigned long long cycles;
extern int stepToAddr, runToAddr, errflg;
extern int trace, sstep, old_trace, old_sstep, exceptions;
extern bool bitfield, simhalt_on, halt, stopInstruction;
extern int inst;
extern int *EA1, *EA2;
extern int EV1, EV2, source, dest, result, global_temp;
extern bool runMode, inputMode, logging, bpRead, bpWrite;
extern char ElogFlag;
extern FILE *ElogFile;
extern unsigned int logMemAddr, logMemBytes;
extern int *readEA, *writeEA;
extern int irq;
extern AnsiString str;
extern bool trace_bit;
extern int seg7loc, LEDloc, switchLoc, pbLoc;
extern bool ROMMap, ReadMap, ProtectedMap, InvalidMap;
extern int ROMStart, ROMEnd, ReadStart, ReadEnd, ProtectedStart, ProtectedEnd, InvalidStart, InvalidEnd;

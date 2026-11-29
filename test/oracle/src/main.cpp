// Oracle driver: loads a memory image, runs Sim68K's exec_inst step by step
// and prints the machine state after every instruction.
#include "stubs.h"


vector<string> simMessages;
Form1_ *Form1 = new Form1_; Hardware_ *Hardware = new Hardware_; Log_ *Log = new Log_; Mem_ *MemoryFrm = new Mem_;
SimIO_ *simIO = new SimIO_; App_ *Application = new App_;
char buffer[256], numBuf[20];
int D[D_REGS], A[A_REGS], PC, OLD_PC;
short SR;
static char memory_buf[MEMSIZE + 16];
char *memory = memory_buf;
unsigned long long cycles;
int stepToAddr, runToAddr, errflg, trace, sstep, old_trace, old_sstep, exceptions;
bool bitfield, simhalt_on = true, halt, stopInstruction;
int inst, *EA1, *EA2, EV1, EV2, source, dest, result, global_temp;
bool runMode, inputMode, logging, bpRead, bpWrite;
char ElogFlag; FILE *ElogFile; unsigned int logMemAddr, logMemBytes;
int *readEA, *writeEA, irq;
AnsiString str;
int seg7loc = 0xE00000, LEDloc = 0xE00010, switchLoc = 0xE00012, pbLoc = 0xE00014;
bool ROMMap, ReadMap, ProtectedMap, InvalidMap;
int ROMStart, ROMEnd, ReadStart, ReadEnd, ProtectedStart, ProtectedEnd, InvalidStart, InvalidEnd;
static vector<string> writes;
void logw(int loc, int data, int size) { char b[64]; snprintf(b, sizeof b, " %X:%X:%X", loc, data & (size == 0xff ? 0xff : size == 0xffff ? 0xffff : -1), size == 0xff ? 1 : size == 0xffff ? 2 : 4); writes.push_back(b); }

int main(int argc, char **argv) {
  // stdin: "entry exceptions bitfield maxsteps" then "address hexbytes" lines
  unsigned entry; int maxSteps, bits;
  if (scanf("%x %d %d %d", &entry, &exceptions, &bits, &maxSteps) != 4) return 1;
  memset(memory_buf, 0xFF, sizeof memory_buf);
  bitfield = bits != 0;
  unsigned addr; char hexbuf[1 << 16];
  while (scanf("%x %65535s", &addr, hexbuf) == 2)
    for (int i = 0; hexbuf[i] && hexbuf[i + 1]; i += 2) { unsigned v; sscanf(hexbuf + i, "%2x", &v); memory[(addr + i / 2) & ADDRMASK] = (char)v; }
  SR = 0x2000; A[7] = 0x00FF0000; A[8] = 0x01000000; PC = OLD_PC = entry;
  for (int step = 0; step < maxSteps; step++) {
    halt = false; writes.clear(); size_t m0 = simMessages.size();
    exec_inst();
    if (errflg) { halt = true; simMessages.push_back("Address or Bus error during exception processing. Execution halted"); }
    OLD_PC = PC;
    printf("%08X %04X", PC, (unsigned short)SR);
    for (int i = 0; i < 8; i++) printf(" %08X", D[i]);
    for (int i = 0; i < 9; i++) printf(" %08X", A[i]);
    printf(" %llu %d |", cycles, halt ? 1 : 0);
    for (auto &w : writes) printf("%s", w.c_str());
    printf(" |");
    for (size_t i = m0; i < simMessages.size(); i++) printf(" %s;", simMessages[i].c_str());
    printf("\n");
    if (halt) break;
  }
  return 0;
}

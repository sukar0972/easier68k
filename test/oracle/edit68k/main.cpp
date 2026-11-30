// Oracle driver: assembles a file with Edit68K's assembler and prints the
// listing, the S-record and the messages it reports.
#include "stubs.h"
vector<string> asmMessages;
Main_ *Main = new Main_; Options_ *Options = new Options_; AssemblerBox_ *AssemblerBox = new AssemblerBox_; App_ *Application = new App_;
TTextStuff *TextStuff;
extern bool listFlag, objFlag, CEXflag, BITflag, CREflag, MEXflag, SEXflag, WARflag;
static void dump(const char *name) { FILE *f = fopen(name, "r"); if (!f) { printf("(none)\n"); return; } int c; while ((c = fgetc(f)) != EOF) putchar(c); fclose(f); }
int main(int argc, char **argv) {
  // argv: source file, bitfield (0/1)
  listFlag = true; objFlag = true; CEXflag = true; BITflag = argc > 2 && atoi(argv[2]); CREflag = true; MEXflag = false; SEXflag = false; WARflag = true;
  char tmp[] = "oracle.tmp";
  assembleFile(argv[1], tmp, AnsiString(argv[1]));
  printf("=== S68\n"); dump(ChangeFileExt(AnsiString(argv[1]), ".S68").c_str());
  printf("=== L68\n"); dump(ChangeFileExt(AnsiString(argv[1]), ".L68").c_str());
  printf("=== MESSAGES\n"); for (auto &m : asmMessages) printf("%s\n", m.c_str());
  return 0;
}

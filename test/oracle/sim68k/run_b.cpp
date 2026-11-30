#include "stubs.h"
#include "OPCODES.H"
int exec_inst()
{
  static int start, finish, exec_result, i, intMask;
  static int temp;

  // Reset read and write flags so when breakpoints are tested for read/write
  // access, we know if this instruction caused a respective read/write.
  bpRead = false;
  bpWrite = false;

  try {

    // if previous instruction caused bus or address error
    if (exec_result == ADDR_ERROR || exec_result == BUS_ERROR)
      errflg = true;            // default to halt simulator
    exec_result = mem_request (&PC, (int) WORD_MASK, (int *)&inst);
    if ( !(exec_result) )
    {
      start = offsets[(inst & FIRST_FOUR) >> 12];
      finish = offsets[((inst & FIRST_FOUR) >> 12) + 1] - 1;

      for (i = start; i <= finish || exec_result == BAD_INST; i++)  // for all offsets
      {
        if( (exec_result == BAD_INST) || ((inst & ~inst_arr[i].mask) == inst_arr[i].val) )
        {
          if (trace) {
            mem_req (PC, (int) WORD_MASK, &temp);
            if(inst == 0xFFFF && temp == 0xFFFF)  // if SIMHALT command
              sprintf(buffer,"PC=%08X  Code=%04X  SIMHALT", PC-2, inst);
            else
              sprintf(buffer,"PC=%08X  Code=%04X  %s", PC-2, inst, inst_arr[i].name);
            Form1->Message->Lines->Add(buffer);

            if (logging)
            {
              // ----- if logging memory -----
              if (ElogFlag == INST_REG_MEM) {     // if logging memory
                int addr = logMemAddr;            // address to log
                int nRows = logMemBytes/16;       // how many rows to log

                fprintf(ElogFile,"\n");           // blank line
                // display memory by rows of 16 bytes
                for (int r=0; r<nRows; r++) {
                  if (addr < 0 || addr >= MEMSIZE)    // if invalid address
                    fprintf(ElogFile,"%08X: Invalid Address",addr);
                  else                                // valid address
                    fprintf(ElogFile,"%08X: ",addr);
                  // display 16 hex bytes of memory
                  for (int i=0; i<16; i++) {
                    if (addr+i >= MEMSIZE)            // if invalid address
                      fprintf(ElogFile,"xx ");        // is this necessary?
                    else
                      fprintf(ElogFile,"%02hX ",(unsigned char)memory[(addr+i) & ADDRMASK]);
                  }
                  // display 16 bytes as ASCII
                  for (int i=0; i<16; i++) {
                    if (addr+i >= MEMSIZE)            // if invalid address
                      fprintf(ElogFile,"-");          // is this necessary?
                    else {
                      if (memory[(addr+i) & ADDRMASK] >= ' ')    // if displayable char
                        fprintf(ElogFile,"%hc",memory[(addr+i) & ADDRMASK]);
                      else
                        fprintf(ElogFile,"-");
                    }
                  }
                  addr += 16;
                  fprintf(ElogFile,"\n");         // new line
                }
              }

              // ----- if logging registers -----
              if (ElogFlag == REGISTERS || ElogFlag == INST_REG_MEM) {
                fprintf(ElogFile,"\n");
                // output registers to log file
                fprintf(ElogFile,"D0=%08lX D4=%08lX A0=%08lX A4=%08lX    T_S__INT___XNZVC\n",
                                  D[0],D[4],A[0],A[4]);
                fprintf(ElogFile,"D1=%08lX D5=%08lX A1=%08lX A5=%08lX SR=",
                                  D[1],D[5],A[1],A[5]);
                for (int j=0; j<16; j++) {        // display each bit of SR
                  if ((0x8000 >> j) & SR)
                    fprintf(ElogFile,"1");
                  else
                    fprintf(ElogFile,"0");
                }
                fprintf(ElogFile,"\nD2=%08lX D6=%08lX A2=%08lX A6=%08lX US=%08lX\n",
                                  D[2],D[6],A[2],A[6],A[7]);
                fprintf(ElogFile,"D3=%08lX D7=%08lX A3=%08lX A7=%08lX SS=%08lX\n",
                                  D[3],D[7],A[3],A[a_reg(7)],A[8]);
              }

              // ----- if logging instruction -----
              if (ElogFlag) {
                if(Form1->lineToLog() == false) {  // output instruction to log file
                  fprintf(ElogFile, buffer); // if source not present output limited info
                  fprintf(ElogFile, "\n");
                }
                fflush(ElogFile);                  // write all bufferred data to file
              }
            } // end if logging
          }

          if (SR & tbit)                        // if trace bit set
            trace_bit = true;
          else
            trace_bit = false;

          if(exec_result != BAD_INST)
            exec_result = (*(names[i]))();        // run the 68000 instruction

          // if previous instruction caused address or bus error but this one did not
          if (errflg && (exec_result != ADDR_ERROR && exec_result != BUS_ERROR))
            errflg = false;                     // don't halt the simulator

          //-------------------------------------------------------------------
          //------------------------ EXCEPTION PROCESSING ---------------------
          //-------------------------------------------------------------------
          if (exceptions)               // if exception processing enabled
          {
            OLD_PC = PC;                //ck 2.9.2

            switch (exec_result)        // these results prevent trace exception
            {
              case BAD_INST : inc_cyc (34);	// Illegal instruction
                OLD_PC -= 2;                    // ck 12-16-2005
                mem_req (0x10, LONG_MASK, &PC);
                exceptionHandler (1, 0, READ);
                break;
              case NO_PRIVILEGE : inc_cyc (34); // Privileged violation
                mem_req (0x20, LONG_MASK, &PC);
                exceptionHandler (1, 0, READ);
                break;
            }
            intMask = 0xFF80 >> (7 - ((SR & intmsk) >> 8)) | 0x40;
            if ( irq & intMask)         // if IRQ
              irqHandler();             // process IRQ

            if (trace_bit)      // if trace exception enabled
            {
              inc_cyc (34);
              mem_req (0x24, LONG_MASK, &PC);
              exceptionHandler (2, 0, READ);
              OLD_PC = PC;              //ck 2.9.2
            }
            switch (exec_result)        // these results do not prevent trace exception
            {
              case SUCCESS  : break;
              case STOP_TRAP : 	        // STOP instruction
                //trace = true;
                Form1->AutoTraceTimer->Enabled = false;
                halt = true;
                if (stopInstruction == false) {
                  stopInstruction = true;
                  Form1->Message->Lines->Add("STOP instruction. Execution halted");
                  Form1->SetFocus();    // bring Form1 to top
                  scrshow();            // update the screen
                }
                break;
              case TRAP_TRAP : inc_cyc (38);
                mem_req (128 + (inst & 0x0f) * 4, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case DIV_BY_ZERO : inc_cyc (42);
                mem_req (0x14, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case CHK_EXCEPTION : inc_cyc (44);
                mem_req (0x18, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case TRAPV_TRAP : inc_cyc (34);
                mem_req (0x1C, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case TRACE_EXCEPTION : inc_cyc(34);
                mem_req(0x24, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case LINE_1010 : inc_cyc(34);
                mem_req (0x28, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
              case LINE_1111 : inc_cyc(34);
                mem_req (0x2C, LONG_MASK, &PC);
                exceptionHandler (2, 0, READ);
                break;
            }
          }
          else        // exception processing not enabled
          {
            switch (exec_result)
            {
              case SUCCESS  : break;
              case BAD_INST : halt = true;	// halt the program
                Form1->Message->Lines->Add(str.sprintf
                    ("Illegal instruction found at location %4x. Execution halted", OLD_PC));
                break;
              case NO_PRIVILEGE : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("supervisor privilege violation at location %4x. Execution halted", OLD_PC));
                break;
              case CHK_EXCEPTION : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("CHK exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              case STOP_TRAP : halt = true;
                Form1->AutoTraceTimer->Enabled = false;
                Form1->Message->Lines->Add(str.sprintf
                    ("STOP instruction executed at location %4x. Execution halted", OLD_PC));
                Log->stopLogWithAnnounce();
                Form1->SetFocus();    // bring Form1 to top
                scrshow();            // update the screen
                Hardware->disable();
                break;
              case TRAP_TRAP : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("TRAP exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              case TRAPV_TRAP : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("TRAPV exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              case DIV_BY_ZERO : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("Divide by zero occurred at location %4x. Execution halted", OLD_PC));
                break;
              case ADDR_ERROR : halt = true;
                Form1->Message->Lines->Add("Execution halted");
                break;
              case BUS_ERROR : halt = true;
                Form1->Message->Lines->Add("Execution halted");
                break;
              case TRACE_EXCEPTION : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("Trace exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              case LINE_1010 : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("Line 1010 Emulator exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              case LINE_1111 : halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("Line 1111 Emulator exception occurred at location %4x. Execution halted", OLD_PC));
                break;
              default: halt = true;
                Form1->Message->Lines->Add(str.sprintf
                    ("Unknown execution error %4x occurred at location %4x. Execution halted", exec_result, OLD_PC));
            }

            if (SR & tbit)
            {
              halt = true;
              Form1->Message->Lines->Add(str.sprintf
                  ("TRACE exception occurred at location %4x. Execution halted", OLD_PC));
            }
          }
          break;        // break out of for loop
        }
        if(i == finish)
          exec_result = BAD_INST;
      } // end for

    } // end if
  } catch( ... ) {
    Form1->AutoTraceTimer->Enabled = false;
    sprintf(buffer, "ERROR: An exception occurred in routine 'exec_inst'.\nPC=%08X  Code=%04X", PC-2, inst);
    Application->MessageBox(buffer, "Error", MB_OK);
    trace = true;       // stop running programs
    sstep = false;
  }

  return 0;
}





/**************************** int exceptionHandler () *****************************

   name       : int exception (class, loc, r_w)
   parameters : int class : class of exception to be taken
                int loc : the address referenced in the case of an
                  address or bus error
                int r_w : in the case of an address or bus error, this
                  tells whether the reference was a read or write
   function   : initiates exception processing by pushing the appropriate
                  exception stack frame on the system stack and turning
                  supervisor mode on and trace mode off.


****************************************************************************/

void exceptionHandler(int clas, int loc, int r_w)
{
  int	infoWord;
  AnsiString str;

  // if SSP on odd address OR outside memory range
  if ( (A[8] % 2) || (A[8] < 0) || ((unsigned int)A[8] > MEMSIZE) ){
    Form1->AutoTraceTimer->Enabled = false;
    Form1->Message->Lines->Add(str.sprintf
          ("Error during Exception Handler: SSP odd or outside memory space "));
    Form1->Message->Lines->Add(str.sprintf ("at location %4x", A[8]));
    trace = true;       // stop running programs
    sstep = false;
    return;
  }
  if ( (clas == 1) || (clas == 2)) {
    A[8] -= 4;		/* create the stack frame for class 1 and 2 exceptions */
    put ((int *)&memory[A[8] & ADDRMASK], OLD_PC, LONG_MASK);
    A[8] -= 2;
    put ((int *)&memory[A[8] & ADDRMASK], (int) SR, (int) WORD_MASK);
  } else {			/* class 0 exception (address or bus error) */
    inc_cyc (50);         /* fifty clock cycles for the address or bus exception */
    A[8] -= 4;		/* now create the exception stack frame */
    put ((int *)&memory[A[8] & ADDRMASK], OLD_PC+2, LONG_MASK);   // OLD_PC+2 to match MECB
    A[8] -= 2;
    put ((int *)&memory[A[8] & ADDRMASK], (int) SR, (int) WORD_MASK);
    A[8] -= 2;
    put ((int *)&memory[A[8] & ADDRMASK], (int) inst, (int) WORD_MASK);
    A[8] -= 4;
    put ((int *)&memory[A[8] & ADDRMASK], loc, LONG_MASK);
    A[8] -= 2;
    if (loc == OLD_PC+2)        // if address exception reading instruction
      infoWord = 0x6;           // function code 110 Supervisor Program
    else                        // else data access error
      infoWord = 0x5;           // function code 101 Supervisor Data
    if (r_w == READ)
      infoWord |= 0x10;
    put ((int *)&memory[A[8] & ADDRMASK], (int)infoWord, (int) WORD_MASK);/* push information word */
  }
  SR = SR | sbit;			/* force processor into supervisor state */
  SR = SR & ~tbit;			/* turn off trace mode */
  trace_bit = false;
}

//---------------------------------------------------------
void irqHandler()
{
  exceptionHandler(2,0,READ);
  SR &= 0xF8FF;                 // clear irq priority bits
  if (irq & 0x40) {             // if IRQ 7
    SR = SR | 0x700;	        // set priority level
    mem_req (0x7C, LONG_MASK, &PC);
    irq &= 0x3F;                // clear irq request
  } else if (irq & 0x20) {      // if IRQ 6
    SR = SR | 0x600;	        // set priority level
    mem_req (0x78, LONG_MASK, &PC);
    irq &= 0x1F;                // clear irq request
  } else if (irq & 0x10) {      // if IRQ 5
    SR = SR | 0x500;	        // set priority level
    mem_req (0x74, LONG_MASK, &PC);
    irq &= 0x0F;                // clear irq request
  } else if (irq & 0x08) {      // if IRQ 4
    SR = SR | 0x400;	        // set priority level
    mem_req (0x70, LONG_MASK, &PC);
    irq &= 0x07;                // clear irq request
  } else if (irq & 0x04) {      // if IRQ 3
    SR = SR | 0x300;	        // set priority level
    mem_req (0x6C, LONG_MASK, &PC);
    irq &= 0x03;                // clear irq request
  } else if (irq & 0x02) {      // if IRQ 2
    SR = SR | 0x200;	        // set priority level
    mem_req (0x68, LONG_MASK, &PC);
    irq &= 0x01;                // clear irq request
  } else if (irq & 0x01) {      // if IRQ 1
    SR = SR | 0x100;	        // set priority level
    mem_req (0x64, LONG_MASK, &PC);
    irq &= 0x00;                // clear irq request
  }
  inc_cyc (34);
}

//---------------------------------------------------------
// Halt Simulator
void haltSimulator()
{
  Form1->AutoTraceTimer->Enabled = false;
  trace = false;
  halt = true;
  Hardware->disable();
  Log->stopLogWithAnnounce();
}
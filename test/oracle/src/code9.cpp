#include "stubs.h"
int	CHK()
{
  int	reg;
  int	temp;

  reg = (inst >> 9) & 0x07;

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  from_2s_comp (EV1, (int) WORD_MASK, &source);
  dest = D[reg] & WORD_MASK;

  cc_update (N_A, GEN, UND, UND, UND, source, D[reg], D[reg], WORD_MASK, 0);

  /* perform the CHK operation */
  if ((dest < 0) || (dest > source))
	return(CHK_EXCEPTION);

  inc_cyc (10);

  return SUCCESS;

}


//-----------------------------------------------------
int	ILLEGAL()
{

return (BAD_INST);

}



int	RESET()
{

if (!(SR & sbit))
	return (NO_PRIVILEGE);

/* assert the reset line to reset external devices */

inc_cyc (132);

return SUCCESS;

}



//-----------------------------------------------------------
//  STOP
int	STOP()
{
  int	temp;
  int	tr_on;
  //AnsiString str;

  inc_cyc (4);

  mem_request (&PC, (int) WORD_MASK, &temp);

  if (!(SR & sbit))
    return (NO_PRIVILEGE);

  if (SR & tbit)
    tr_on = true;
  else
    tr_on = false;

  SR = temp & WORD_MASK;
  if (tr_on)
    SR = SR | tbit;

  if (!(SR & sbit))
    return (NO_PRIVILEGE);

  if (tr_on)
    return (TRACE_EXCEPTION);

  //if (tr_on)
  //  return (SUCCESS);
  //else
  return (STOP_TRAP);
}

int	TRAPV()
{

if (SR & vbit)
	return (TRAPV_TRAP);

inc_cyc (4);

return SUCCESS;

}

int     LINE1010()
{
  return LINE_1010;
}

// Fxxx instruction.
// A special case is FFFF FFFF the Sim68K command (SIMHALT) to stop execution.
int     LINE1111()
{
  int	temp;
  mem_req (PC, (int) WORD_MASK, &temp);
  if(inst == 0xFFFF && temp == 0xFFFF && simhalt_on)  // if SIMHALT command
  {
    PC += 2;    // position at next instruction
    Form1->AutoTraceTimer->Enabled = false;
    trace = false;
    halt = true;
    Hardware->disable();
    Log->stopLogWithAnnounce();
    return SUCCESS;
  }
  return LINE_1111;
}















int TRAP(){ return (inst & 0x0F) == 15 ? SUCCESS : TRAP_TRAP; }

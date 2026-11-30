#include "stubs.h"

/***************************** 68000 SIMULATOR ****************************

File Name: CODE1.C
Version: 1.0

The instructions implemented in this file are the MOVE instructions:

   MOVE, MOVEP, MOVEA, MOVE_FR_SR, MOVE_TO_CCR, MOVE_TO_SR, MOVEM,
   MOVE_USP, MOVEQ

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/





/* the following two arrays specify the execution times of the MOVE
	instruction, for BYTE_MASK/WORD_MASK operands and for int operands */

int	move_bw_times [12][9] = {
            4,    4,    8,    8,    8,   12,   14,   12,   16 ,
            4,    4,    8,    8,    8,   12,   14,   12,   16 ,
            8,    8,   12,   12,   12,   16,   18,   16,   20 ,
            8,    8,   12,   12,   12,   16,   18,   16,   20 ,
           10,   10,   14,   14,   14,   18,   20,   18,   22 ,
           12,   12,   16,   16,   16,   20,   22,   20,   24 ,
           14,   14,   18,   18,   18,   22,   24,   22,   26 ,
           12,   12,   16,   16,   16,   20,   22,   20,   24 ,
           16,   16,   20,   20,   20,   24,   26,   24,   28 ,
           12,   12,   16,   16,   16,   20,   22,   20,   24 ,
           14,   14,   18,   18,   18,   22,   24,   22,   26 ,
            8,    8,   12,   12,   12,   16,   18,   16,   20   };


int	move_l_times [12][9] = {
            4,    4,   12,   12,   12,   16,   18,   16,   20 ,
            4,    4,   12,   12,   12,   16,   18,   16,   20 ,
           12,   12,   20,   20,   20,   24,   26,   24,   28 ,
           12,   12,   20,   20,   20,   24,   26,   24,   28 ,
           14,   14,   22,   22,   22,   26,   28,   26,   30 ,
           16,   16,   24,   24,   24,   28,   30,   28,   32 ,
           18,   18,   26,   26,   26,   30,   32,   30,   34 ,
           16,   16,   24,   24,   24,   28,   30,   28,   32 ,
           20,   20,   28,   28,   28,   32,   34,   32,   36 ,
           16,   16,   24,   24,   24,   28,   30,   28,   32 ,
           18,   18,   26,   26,   26,   30,   32,   30,   34 ,
           12,   12,   20,   20,   20,   24,   26,   24,   28   };


/* the following two arrays specify the instruction execution times
	for the MOVEM instruction for memory-to-reg and reg-to-memory cases */

int     movem_t_r_times[11] = {
        0,    0,    12,   12,    0,   16,   18,   16,   20,   16,   18  };

int     mover_t_m_times[11] = {
        0,    0,     8,    0,    8,   12,   14,   12,   16,    0,    0  };
		


//----------------------------------------------------------------------------
int	MOVE()
{
int	size;		 	/* 'size' holds the instruction size */
int	src, dst;		/* 'src' and 'dst' hold the addressing mode codes */
			 	/* for instruction execution time computation */

/* MOVE has a different format for size field than all other instructions */
/* so we can't use the 'decode_size' function */
switch ( (inst >> 12) & 0x03)
	{
	case 0x01 : size = BYTE_MASK;			/* bit pattern '01' */
		         break;
	case 0x03 : size = WORD_MASK;			/* bit pattern '10' */
		         break;
	case 0x02 : size = LONG_MASK;			/* bit pattern '11' */
		         break;
	default   : return (BAD_INST);		/* bad size field */
	}

// the following gets the effective addresses for the source and destination operands
int error = eff_addr(size, ALL_ADDR, false);
if (error)              // if address error
  return error;         // return error code

error = eff_addr(size, DATA_ALT_ADDR, false);
if (error)              // if address error
  return error;         // return error code

dest = EV2;    				/* set 'dest' for use in 'cc_update' */

put (EA2, EV1, size);	       		/* perform the move to '*EA2' */
value_of (EA2, &EV2, size);		/* set 'EV2' for use in 'cc_update' */

src = eff_addr_code(inst,0);		/* get the addressing mode codes */
dst = eff_addr_code(inst,6);

if (size == LONG_MASK)			/* use the codes in instruction time computation */
	inc_cyc (move_l_times [src] [dst]);
else
	inc_cyc (move_bw_times [src] [dst]);

/* now update the condition codes */
cc_update (N_A, GEN, GEN, ZER, ZER, EV1, dest, EV2, size, 0);

/* return the value for 'success' */
return SUCCESS;
}


//----------------------------------------------------------------------------
int	MOVEP()
{
  int	address, Dx, disp, count, direction, reg;
  int	temp, size;

  if ((inst & 0x100) == 0)      // ck v2.3
    return(BAD_INST);

  mem_request (&PC, (int) WORD_MASK, &temp);
  from_2s_comp (temp, (int) WORD_MASK, &temp);

  address = A[a_reg(inst&0x07)] + temp;

  direction = inst & 0x80;

  if (inst & 0x40)
  {
    size = LONG_MASK;
    count = 4;
  } else {
    size = WORD_MASK;
    count = 2;
  }

  reg = (inst >> 9) & 0x07;
  Dx = D[reg] & size;

  for (;count > 0; count--)
  {
    disp = 8 * (count - 1);
    if (direction)
      mem_put ( (int)((Dx >> disp) & BYTE_MASK) , address, (int) BYTE_MASK);
    else {
      mem_req (address, (int) BYTE_MASK, &temp);
      switch  (count) {
	case 4 : D[reg] = (D[reg] & 0x00ffffff) | (temp * 0x1000000);
		 break;
	case 3 : D[reg] = (D[reg] & 0xff00ffff) | (temp * 0x10000);
		 break;
	case 2 : D[reg] = (D[reg] & 0xffff00ff) | (temp * 0x100);
		 break;
	case 1 : D[reg] = (D[reg] & 0xffffff00) | (temp);
		 break;
      }
    }
    address += 2;
  }

  inc_cyc ( (size == LONG_MASK) ? 24 : 16);
  return SUCCESS;
}



//----------------------------------------------------------------------------
int	MOVEA()
{
int	size;
int	src;

if (inst & 0x1000)
	size = WORD_MASK;
else
	size = LONG_MASK;

src = eff_addr_code(inst,0);
if (size == WORD_MASK)
	inc_cyc (move_bw_times[src][1]);
else
	inc_cyc (move_l_times[src][1]);

int error = eff_addr(size, ALL_ADDR, false);
if (error)              // if address error
  return error;         // return error code

if (size == WORD_MASK)
	sign_extend ((int)EV1, (int) WORD_MASK, &EV1);

A[a_reg((inst >> 9) & 0x07)] = EV1;

return SUCCESS;

}



//----------------------------------------------------------------------------
int	MOVE_FR_SR()
{

  int error = eff_addr((int)WORD_MASK, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  put (EA1, (int) SR, (int) WORD_MASK);
  inc_cyc ((inst & 0x0030) ? 8 : 6);
  return SUCCESS;
}



//----------------------------------------------------------------------------
int	MOVE_TO_CCR()
{
  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  put ((int *)&SR, EV1, (int) BYTE_MASK);
  inc_cyc (12);

  return SUCCESS;
}



//----------------------------------------------------------------------------
int	MOVE_TO_SR()
{
  if (! (SR & sbit))
    return (NO_PRIVILEGE);

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  put ((int *)&SR, EV1, (int) WORD_MASK);
  inc_cyc (12);
  return SUCCESS;
}


//------------------------------------------------------------------
// ck April 15, 2002 Fixed bug in MOVEM.L (A7)+/Dn-Dn
// CK 5-1-2007 bug fix when destination An is included in register list
int	MOVEM()
{
  int	direction, addr_modes_mask, counter, addr_mode;
  int	displacement, address, total_displacement;
  int	size, mask_list, temp;
  uint  saveAn = A[a_reg(inst & 0x7)];  // save possible destination (CK 5-1-2007)

  mem_request (&PC, (int) WORD_MASK, &mask_list);

  if (inst & 0x0040)
    size = LONG_MASK;
  else
    size = WORD_MASK;

  if ((direction = (inst & 0x0400)) != 0)
    addr_modes_mask = CONTROL_ADDR | bit_4;
  else
    addr_modes_mask = CONT_ALT_ADDR | bit_5;

  int error = eff_addr(size, addr_modes_mask, false);
  if (error)              // if address error
    return error;         // return error code

  address = (int) ( (int)EA1 - (int)&memory[0]);
  total_displacement = address;

  if ((inst & 0x0038) != 0x20) {
    if (size == WORD_MASK)
      displacement = 2;
    else
      displacement = 4;
  } else {
    if (size == WORD_MASK)
      displacement = -2;
    else
      displacement = -4;
  }

  addr_mode = eff_addr_code (inst,0);

  if (direction)
    inc_cyc (movem_t_r_times[addr_mode]);       // memory to registers
  else
    inc_cyc (mover_t_m_times[addr_mode]);	// registers to memory

  for (counter = 0; counter < 16; counter++) {
    if (mask_list & (1 << counter)) {
      if (size == LONG_MASK)
	inc_cyc (8);
      else
	inc_cyc (4);
      if (direction) {                          // if memory to registers
	if (size == WORD_MASK) {        // if size is WORD_MASK then sign-extend
	  mem_req (address, (int) WORD_MASK, &temp);
	  sign_extend ((int) temp, WORD_MASK, &temp);   // ck 8-10-2005
	} else                          // ck added this mem_req
	  mem_req (address, (int) LONG_MASK, &temp);
	if (counter < 8)
	  D[counter] = temp;
	else
	  A[a_reg(counter - 8)] = temp;
      }	else {                                  // else, registers to memory
	if ((inst & 0x38) == 0x20) {            // if -(An)
	  if (counter < 8)
            if ( (inst & 0x7) == (7 - counter)) // if writing destination An (CK 5-1-2007)
              mem_put (saveAn, address, size);
            else
	      mem_put (A[a_reg(7 - counter)], address, size);
	  else
	    mem_put (D[15 - counter], address, size);
	} else {
	  if (counter < 8)
	    mem_put (D[counter], address, size);
	  else
            mem_put (A[a_reg(counter - 8)], address, size);
	}
      }
      address += displacement;
    }
  }
  //address -= displacement;    // CK 5-1-2007
  total_displacement = address - total_displacement;

  // if pre-decrement or post-increment modes then change the value
  // of the address register appropriately
  if ( ((inst & 0x38) == 0x20) || ( (inst & 0x38) == 0x18) )
  {
    A[a_reg(inst & 0x7)] = saveAn;      // restore incase it was also destination
    A[a_reg(inst & 0x7)] += total_displacement;
  }
  return SUCCESS;

}



//----------------------------------------------------------------------------
int	MOVE_USP()
{
int	reg;

if (!(SR & sbit))
	return (NO_PRIVILEGE);		/* supervisor state not on */

reg = inst & 0x7;
if (reg == 7)
	reg = 8;

if (inst & 0x8)
	A[reg] = A[7];
else
	A[7] = A[reg];

inc_cyc (4);

return SUCCESS;

}



//----------------------------------------------------------------------------
int	MOVEQ()
{
int	reg;

reg = (inst >> 9) & 0x7;
source = inst & 0xff;
dest = D[reg];

/* the data register is sign extended to a longword */
sign_extend ((int)source, (int) BYTE_MASK, &D[reg]);
sign_extend ((int)D[reg], (int) WORD_MASK, &D[reg]);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, D[reg], LONG_MASK, 0);
inc_cyc (4);
return SUCCESS;

}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE2.C
Version: 1.0

The instructions implemented in this file are the data movement instructions
   other than the MOVE instructions:

		EXG, LEA, PEA, LINK, UNLK

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/





//----------------------------------------------------------------------------
int	EXG()
{
  int	temp_reg;
  int	Rx, Ry;

  Rx = (inst >> 9) & 0x07;
  Ry = inst & 0x07;
  switch ((inst >> 3) & 0x1f) {
    case 0x08: temp_reg = D[Rx];
               D[Rx] = D[Ry];
               D[Ry] = temp_reg;
               break;
    case 0x09: temp_reg = A[a_reg(Rx)];
               A[a_reg(Rx)] = A[a_reg(Ry)];
               A[a_reg(Ry)] = temp_reg;
               break;
    case 0x11: temp_reg = D[Rx];
               D[Rx] = A[a_reg(Ry)];
               A[a_reg(Ry)] = temp_reg;
               break;
    default  : return (BAD_INST);	/* bad op_mode field */
  }

  inc_cyc (6);
  return SUCCESS;
}



//------------------------------------------------------------------------
//  LEA
//  ck. Changed size to BYTE_MASK to prevent address error when effective
//      address was odd and eff_addr called value_of.
int	LEA()
{
  int	reg;
  int	size;

  reg = (inst >> 9) & 0x07;

  if (eff_addr_noread (BYTE_MASK, CONTROL_ADDR, false))
    return (BAD_INST);		// bad instruction format

  // perform the LEA operation
  A[a_reg(reg)] = (int) ((int)EA1 - (int)&memory[0]);
  if ((inst & 0x003F) == 0x0038)  // if Abs.W   ck 2.9.3
    sign_extend ((int)A[a_reg(reg)], WORD_MASK, &A[a_reg(reg)]);

  switch (eff_addr_code (inst, 0)) {
    case 0x02 : inc_cyc (4);
      break;
    case 0x05 : inc_cyc (8);
      break;
    case 0x06 : inc_cyc (12);
      break;
    case 0x07 : inc_cyc (8);
      break;
    case 0x08 : inc_cyc (12);
      break;
    case 0x09 : inc_cyc (8);
      break;
    case 0x0a : inc_cyc (12);
      break;
  }
  return SUCCESS;
}



//----------------------------------------------------------------------------
int	PEA()
{
  int ea;

  if (eff_addr_noread (LONG_MASK, CONTROL_ADDR, false))
    return (BAD_INST);		// bad instruction format

  // push the longword address computed by the
  // effective address routine onto the stack

  A[a_reg(7)] -= 4;

  ea = ((int)EA1 - (int)&memory[0]);
  if ((inst & 0x003F) == 0x0038)  // if Abs.W  ck 2.9.3
    sign_extend ((int)ea, WORD_MASK, &ea);

  put ((int*)&memory[A[a_reg(7)]], ea, LONG_MASK);

  switch (eff_addr_code (inst, 0)) {
    case 0x02 : inc_cyc (12);
      break;
    case 0x05 : inc_cyc (16);
      break;
    case 0x06 : inc_cyc (20);
      break;
    case 0x07 : inc_cyc (16);
      break;
    case 0x08 : inc_cyc (20);
      break;
    case 0x09 : inc_cyc (16);
      break;
    case 0x0a : inc_cyc (20);
      break;
  }
  return SUCCESS;
}




//----------------------------------------------------------------------------
int	LINK()
{
  int	reg;
  int	temp, displacement;

  reg = inst & 0x07;

  mem_request (&PC, (int) WORD_MASK, &temp);
  from_2s_comp(temp, (int) WORD_MASK, &displacement);

  // perform the LINK operation
  A[a_reg(7)] -= 4;
  put ((int *)&memory[A[a_reg(7)]], A[reg], LONG_MASK);
  A[reg] = A[a_reg(7)];
  A[a_reg(7)] = A[a_reg(7)] + displacement;

  inc_cyc (16);

  return SUCCESS;

}



//----------------------------------------------------------------------------
int	UNLK()
{
  int	reg;

  reg = inst & 0x07;

  A[a_reg(7)] = A[reg];
  mem_req ( (int) A[a_reg(7)], LONG_MASK, &A[reg]);
  A[a_reg(7)] += 4;

  inc_cyc (12);

  return SUCCESS;

}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE3.C
Version: 1.0

The instructions implemented in this file are the integer arithmetic
	operations:

		ADD, ADDA, ADDI, ADDQ, ADDX, SUB, SUBA, SUBI, SUBQ, SUBX

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/






int	ADD()
{
  int	addr_modes_mask; 	/* holds mask for use in 'eff_addr()' */
  int	reg;		 	/* holds data register number */
  int	size;		 	/* holds instruction size */
  int     error;

  /* compute addressing modes mask from appropriate bit in instruction WORD_MASK */
  addr_modes_mask = (inst & 0x0100) ? MEM_ALT_ADDR : ALL_ADDR;

  /* the following statement decodes the instruction size using */
  /* decode_size(), then decodes the effective address using eff_addr() */
  if (decode_size(&size)) 	// if size is bad then return 'bad instruction'
    return (BAD_INST);

  error = eff_addr(size, addr_modes_mask, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;		/* get data register number */

  /* now perform the addition according to instruction format */
  /* instruction bit 8 'on' means data register to effective-address */
  /* instruction bit 8 'off' means effective-address to data register */
  if (inst & 0x0100) {
          source = D[reg];
          dest = EV1;
          put (EA1, source + dest, size);	/* use 'put' to deposit result */
          value_of (EA1, &result, size);	/* set 'result' for use in 'cc_update' */
          }
  else {
          source = EV1;		/* get source. 'EV1' was set in 'eff_addr()' */
          dest = D[reg];		/* get destination */
          put (&D[reg], source + dest, size);
          result = D[reg];	/* set 'result' for use in 'cc_update()' */
          }

  /* update the condition codes */
  cc_update (GEN, GEN, GEN, CASE_1, CASE_5, source, dest, result, size, 0);

  /* now update the cycle counter appropriately depending on the instruction */
  /* size and the instruction format */
  if (inst & 0x0100) {          // if (<ea>)+(<Dn>) --> <ea>
    inc_cyc ( (size == LONG_MASK) ? 12 : 8);
  } else {
    if (size == LONG_MASK) {
      if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
        inc_cyc (8);
      else
        inc_cyc (6);
    } else {
      inc_cyc (4);
    }
  }

  /* return 'success' */
  return SUCCESS;

}


int	ADDA()
{
  int	size;
  int	reg;

  if (inst & 0x0100)
          size = LONG_MASK;
  else
          size = WORD_MASK;

  int error = eff_addr(size, ALL_ADDR, true);
  if (error)              // if address error
    return error;         // return error code


  reg = (inst >> 9) & 0x0007;

  if (size == WORD_MASK)                          // ck 1/22/2003
          sign_extend ((int)EV1, WORD_MASK, &EV1);

  source = EV1;
  dest = A[a_reg(reg)];

  //put (&A[a_reg(reg)], source + dest, size);    CK 11/6/2002
  put (&A[a_reg(reg)], source + dest, LONG_MASK); // always uses 32bits of Areg


  if (size == LONG_MASK) {
          if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
                  inc_cyc (8);
          else
                  inc_cyc (6);
          }
  else
          inc_cyc (8);

  return SUCCESS;

}


//--------------------------------------------------------------------------
int	ADDI()
{
  int	size;

  if (decode_size(&size))
    return (BAD_INST);			// bad instruction format

  mem_request (&PC, size, &source);

  int error = eff_addr(size, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  dest = EV1;
  put (EA1, source + dest, size);
  value_of (EA1, &result, size);
  cc_update (GEN, GEN, GEN, CASE_1, CASE_5, source, dest, result, size, 0);

  if (inst & 0x0038) {
    inc_cyc ( (size == LONG_MASK) ? 20 : 12);
  } else {
    inc_cyc ( (size == LONG_MASK) ? 16 : 8);
  }
  return SUCCESS;
}



//----------------------------------------------------------------------------
int	ADDQ()
{
  int	size;

  if (decode_size(&size))
          return (BAD_INST);			/* bad size format */

  if ((inst & 0x38) == 0x8)		/* if address reg direct, operation is int */
          size = LONG_MASK;

  int error = eff_addr(size, ALTERABLE_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  source = ((inst >> 9) & 0x07);
  if (source == 0) 			/* if source is '0', that corresponds to '8' */
          source = 8;

  dest = EV1;

  put (EA1, source + dest, size);
  value_of (EA1, &result, size);

  if (!((inst & 0x38) == 0x8))   /* if address reg direct, cc's not affected */
  cc_update (GEN, GEN, GEN, CASE_1, CASE_5, source, dest, result, size, 0);

  switch (inst & 0x0038) {
          case 0x0  : inc_cyc ( (size == LONG_MASK) ? 8 : 4);
                      break;
          case 0x8  : inc_cyc (8);        // CK 12-17-2005
                      break;
          default   : inc_cyc ( (size == LONG_MASK) ? 12 : 8);
                      break;
          }

  return SUCCESS;

}



//----------------------------------------------------------------------------
int	ADDX()
{
    int size;
    int  Rx, Ry, decrement=1;

    if (decode_size(&size)) return (BAD_INST);

    Ry = inst & 0x0007;         // source
    Rx = (inst >> 9) & 0x0007;  // destination

    // perform the ADDX operation
    if (inst & 0x0008) {        // -(Ay), -(Ax) addressing mode
        Rx = a_reg(Rx);
        Ry = a_reg(Ry);
        if (size == WORD_MASK)
            decrement = 2;
        if (size == LONG_MASK)
            decrement = 4;
        A[Ry] -= decrement;
        mem_req ((int) A[Ry], size, &source);
        A[Rx] -= decrement;
        if(mem_req ((int) A[Rx], size, &dest) == BUS_ERROR)
          A[Rx] += decrement; // Bus Error on destination does not decrement An
        else {
          put ((int *)&memory[A[Rx]], source + dest + ((SR & xbit) >> 4), size);
          mem_req ((int) A[Rx], size, &result);
        }
    }
    else        // Dy,Dx addressing mode
    {
        source = D[Ry] & size;
        dest = D[Rx] & size;
        put (&D[Rx], source + dest + ((SR & xbit) >> 4), size);
        result = D[Rx] & size;
    }

    cc_update (GEN, GEN, CASE_1, CASE_1, CASE_5, source, dest, result, size, 0);

    if (size == LONG_MASK)
        inc_cyc ( (inst & 0x0008) ? 30 : 8);
    else
        inc_cyc ( (inst & 0x0008) ? 18 : 4);

  return SUCCESS;
}


//----------------------------------------------------------------------------
int	SUB()
{
  int	addr_modes_mask, reg;
  int	size;

  addr_modes_mask = (inst & 0x0100) ? MEM_ALT_ADDR : ALL_ADDR;

  if (decode_size(&size))
    return (BAD_INST);	// bad instruction format

  int error = eff_addr(size, addr_modes_mask, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;

  if (inst & 0x0100)
          {
          source = D[reg] & size;
          dest = EV1 & size;
          put (EA1, dest - source, size);
          value_of (EA1, &result, size);
          }
  else
          {
          source = EV1 & size;
          dest = D[reg] & size;
          put (&D[reg], dest - source, size);
          result = D[reg] & size;
          }

  cc_update (GEN, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);

  if (inst & 0x0100) {
          inc_cyc ( (size == LONG_MASK) ? 12 : 8);
          }
  else {
          if (size == LONG_MASK) {
                  if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
                          inc_cyc (8);
                  else
                          inc_cyc (6);
                  }
          else {
                  inc_cyc (4);
                  }
          }

  return SUCCESS;

}


//----------------------------------------------------------------------------
int	SUBA()
{
  int	size;
  int	reg;

  if (inst & 0x0100)
          size = LONG_MASK;
  else
          size = WORD_MASK;

  int error = eff_addr(size, ALL_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;

  if (size == WORD_MASK)                          // ck 1/22/2003
          sign_extend ((int)EV1, WORD_MASK, &EV1);

  source = EV1;
  dest = A[a_reg(reg)];

  //put (&A[a_reg(reg)], dest - source, size);    // CK 11/6/2002
  put (&A[a_reg(reg)], dest - source, LONG_MASK); // always uses 32bits of Areg

  if (size == LONG_MASK) {
          if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
                  inc_cyc (8);
          else
                  inc_cyc (6);
          }
  else
          inc_cyc (8);

  return SUCCESS;

}


//----------------------------------------------------------------------------
int	SUBI()
{
  int	size;

  if (decode_size(&size))
    return (BAD_INST);		     // bad instruction format

  mem_request (&PC, size, &source);

  int error = eff_addr(size, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  dest = EV1;

  put (EA1, dest - source, size);
  value_of (EA1, &result, size);

  cc_update (GEN, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);

  if (inst & 0x0038) {
          inc_cyc ( (size == LONG_MASK) ? 20 : 12);
          }
  else {
          inc_cyc ( (size == LONG_MASK) ? 16 : 8);
          }

  return SUCCESS;

}



//----------------------------------------------------------------------------
int	SUBQ()
{
  int	size;

  if (decode_size(&size))
    return (BAD_INST);			/* bad size format */

  if ((inst & 0x38) == 0x8)		/* if address reg direct, operation is int */
          size = LONG_MASK;

  int error = eff_addr(size, ALTERABLE_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  source = ((inst >> 9) & 0x07);
  if (source == 0) 			/* if source is '0', that corresponds to '8' */
          source = 8;

  dest = EV1;

  put (EA1, dest - source, size);
  value_of (EA1, &result, size);

  if (!((inst & 0x38) == 0x8))   /* if address reg direct, cc's not affected */
  cc_update (GEN, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);

  switch (inst & 0x0038) {
          case 0x0  : inc_cyc ( (size == LONG_MASK) ? 8 : 4);
                      break;
          case 0x8  : inc_cyc (8);        // CK 12-17-2005
                      break;
          default   : inc_cyc ( (size == LONG_MASK) ? 12 : 8);
                      break;
          }

  return SUCCESS;

}




//----------------------------------------------------------------------------
int	SUBX()
{
    int size;
    int	Rx, Ry, decrement=1;

    if (decode_size(&size))
        return (BAD_INST);

    Ry = inst & 0x0007;           // source
    Rx = (inst >> 9) & 0x0007;    // destination

    // perform the SUBX operation
    if (inst & 0x0008) {        // -(Ay),-(Ax) addressing mode
        Rx = a_reg(Rx);
        Ry = a_reg(Ry);
        if (size == WORD_MASK)
            decrement = 2;
        if (size == LONG_MASK)
            decrement = 4;
        A[Ry] -= decrement;
        mem_req ((int) A[Ry], size, &source);
        A[Rx] -= decrement;
        if(mem_req ((int) A[Rx], size, &dest) == BUS_ERROR)
          A[Rx] += decrement;   // Bus Error on destination does not decrement An
        else {
          put ((int *)&memory[A[Rx]], dest - source - ((SR & xbit)>> 4), size);
          mem_req ((int) A[Rx], size, &result);
        }
    }
    else        // Dy,Dx addressing mode
    {
        source = D[Ry] & size;
        dest = D[Rx] & size;
        put (&D[Rx], dest - source - ((SR & xbit) >> 4), size);
        result = D[Rx] & size;
    }

  cc_update (GEN, GEN, CASE_1, CASE_2, CASE_6, source, dest, result, size, 0);

  if (size == LONG_MASK)
     inc_cyc ( (inst & 0x0008) ? 30 : 8);
  else
     inc_cyc ( (inst & 0x0008) ? 18 : 4);

  return SUCCESS;

}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE4.C

The instructions implemented in this file are the integer arithmetic
	operations:

		DIVS, DIVU, MULS, MULU, NEG, NEGX, CMP, CMPA, CMPI, CMPM,
		TST, CLR, EXT

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/



/*
 * Compute exact number of CPU cycles taken
 * by DIVU and DIVS on a 68000 processor.
 *
 * Copyright (c) 2005 by Jorge Cwik, pasti@fxatari.com
 *
 * This is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this software; if not, write to the Free Software
 * Foundation, Inc., 59 Temple Place, Suite 330, Boston, MA  02111-1307  USA
 *

 The routines below take dividend and divisor as parameters.
 They return 0 if division by zero, or exact number of cycles otherwise.

 The number of cycles returned assumes a register operand.
 Effective address time must be added if memory operand.

 For 68000 only (not 68010, 68012, 68020, etc).
 Probably valid for 68008 after adding the extra prefetch cycle.

 Best and worst cases for register operand:
 (Note the difference with the documented range.)

 DIVU:
 Overflow (always): 10 cycles.
 Worst case: 136 cycles.
 Best case: 76 cycles.

 DIVS:
 Absolute overflow: 16-18 cycles.
 Signed overflow is not detected prematurely.

 Worst case: 156 cycles.
 Best case without signed overflow: 122 cycles.
 Best case with signed overflow: 120 cycles

*/

// Change this depending on architecture
// This code assumes int is 32 bits and short is 16 bits

typedef unsigned int DWORD;
typedef unsigned short WORD;
typedef signed int LONG;
typedef signed short SHORT;

//
// DIVU
// Unsigned division
//

unsigned getDivu68kCycles( DWORD dividend, WORD divisor)
{
	unsigned mcycles;
	DWORD hdivisor;
	int i;

	if( (WORD) divisor == 0)
		return 0;

	// Overflow
	if( (dividend >> 16) >= (DWORD)divisor)
		return (mcycles = 5) * 2;

	mcycles = 38;
	hdivisor = ((DWORD) divisor) << 16;

	for( i = 0; i < 15; i++)
	{
		DWORD temp;
		temp = dividend;

		dividend <<= 1;

		// If carry from shift
		if( (LONG) temp < 0)
		{
			dividend -= hdivisor;
		}

		else
		{
			mcycles += 2;
			if( dividend >= hdivisor)
			{
				dividend -= hdivisor;
				mcycles--;
			}
		}
	}

	return mcycles * 2;
}

//
// DIVS
// Signed division
//

unsigned getDivs68kCycles( LONG dividend, SHORT divisor)
{
	unsigned mcycles;
	unsigned aquot;
	int i;

	if( (SHORT) divisor == 0)
		return 0;

	mcycles = 6;

	if( dividend < 0)
		mcycles++;

	// Check for absolute overflow
	if( ((DWORD) abs( dividend) >> 16) >= (DWORD) abs( divisor))
	{
		return (mcycles + 2) * 2;
	}

	// Absolute quotient
	aquot = (DWORD) abs( dividend) / (WORD) abs( divisor);

	mcycles += 55;

	if( divisor >= 0)
	{
		if( dividend >= 0)
			mcycles--;
		else
			mcycles++;
	}

	// Count 15 msbits in absolute of quotient

	for( i = 0; i < 15; i++)
	{
		if( (SHORT) aquot >= 0)
			mcycles++;
		aquot <<= 1;
	}


	return mcycles * 2;
}


// -----------------------------------------------
int	DIVS()
{
  int	reg;            //, overflow;
  int	remainder;
  __int64 result64;

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)            // if address error
    return error;       // return error code

  reg = (inst >> 9) & 0x0007;

  from_2s_comp (EV1 & WORD_MASK, (int) WORD_MASK, &source);
  from_2s_comp (D[reg], LONG_MASK, &dest);

  if (source == 0)
    return (DIV_BY_ZERO);		// initiate exception processing

  result64 = ((__int64)dest / source);
  if (result64 > 32767 || result64 < -32768)  // if overflow
    SR |= vbit;
  else {
    SR &= ~vbit;
    result = result64 & 0xffff;
    remainder = (dest % source) & 0xffff;
    D[reg] = result | (remainder * 0x10000);
    cc_update (N_A, GEN, GEN, N_A, ZER, source, dest, result, (int) WORD_MASK, 0);
  }
  inc_cyc (getDivs68kCycles( (LONG) dest, (SHORT) source));
  return SUCCESS;
}


//------------------------------------------------
// DIVU <ea>,Dn
// Destination / Source --> Destination
// Size = Word
// Divide the destination operand by the source operand and store the result
// in the destination. The destination operand is a int operand (32 bits) and
// the source operand is a word (16 bit) operand. The operation is performed
// using unsigned arithmetic. The result is a 32-bit result such that:
//   1. The quotient is in the lower word (least significant 16 bits)
//   2. The remainder is in the upper word (most significant 16 bits)
// Two special condition may arise:
//   1. Division by zero causes a trap
//   2. Overflow may be detected and set before completion of the instruction.
//      If overflow is detected, the condition is flagged but the operands
//      are unaffected.
int	DIVU()
{
  int reg;

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;

  source = EV1 & WORD_MASK;
  dest = D[reg];

  if (source == 0)
    return (DIV_BY_ZERO);		// initiate exception processing

  if ( ((unsigned)dest / source) > WORD_MASK)
    SR |= vbit; 		        // check for overflow
  else {
    SR &= ~vbit;
    D[reg] = result =(((unsigned)dest / source) & 0xffff) |
                      (((unsigned)dest % source) * 0x10000);
    cc_update (N_A, GEN, GEN, N_A, ZER, source, dest, result, (int) WORD_MASK, 0);
  }

  inc_cyc (getDivu68kCycles((DWORD)dest, (WORD)source));
  return SUCCESS;
}


//------------------------------------------------
int	MULS()
{
  int	reg;

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;

  from_2s_comp (EV1 & WORD_MASK, (int) WORD_MASK, &source);
  from_2s_comp (D[reg] & WORD_MASK, (int) WORD_MASK, &dest);

  D[reg] = result = source * dest;

  cc_update (N_A, GEN, GEN, CASE_9, ZER, source, dest, result, (int) LONG_MASK, 0);  // ck 8-10-2005

  // timing 38 + 2n clocks where n is
  // concatanate the <ea> with a zero as the LSB;
  // n is the number of transitions from 0 to 1 or 1 to 0 in the 17-bit source
  int s17 = source & 0x0FFFF;
  int n = 0, m = 0;
  for (int i=0; i<16; i++) {
    if ((s17 & 1) != m) {
      n++;
      m = s17 & 1;
    }
    s17 = s17 >> 1;
  }
  inc_cyc (38 + (2*n));

  return SUCCESS;

}


//------------------------------------------------
int	MULU()
{
  int	reg;

  int error = eff_addr((int)WORD_MASK, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  reg = (inst >> 9) & 0x0007;

  source = EV1 & WORD_MASK;
  dest = D[reg] & WORD_MASK;

  D[reg] = result = source * dest;

  cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, LONG_MASK, 0);

  // timing 38 + 2n clocks where n is
  // the number of ones in the source
  int s17 = source & 0x0FFFF;
  int n = 0;
  for (int i=0; i<16; i++) {
    if ((s17 & 1))
      n++;
    s17 = s17 >> 1;
  }
  inc_cyc (38 + (2*n));

  return SUCCESS;

}


//------------------------------------------------
int	NEG()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);	 // bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

source = dest = EV1 & size;

/* perform the NEG operation */
put (EA1, -dest, size);
value_of (EA1, &result, size);

cc_update (GEN, GEN, GEN, CASE_3, CASE_4, source, dest, result, size, 0);

if (inst & 0x0030)
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
else 
	inc_cyc ( (size == LONG_MASK) ? 6 : 4);

return SUCCESS;

}


//------------------------------------------------
int	NEGX()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);  	// bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

dest = dest = EV1 & size;

/* perform the NEGX operation */
put (EA1, -dest - ((SR & xbit) >> 4), size);
value_of (EA1, &result, size);

cc_update (GEN, GEN, CASE_1, CASE_3, CASE_4, source, dest, result, size, 0);

if (inst & 0x0030) {
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 6 : 4);
	}

return SUCCESS;

}


//------------------------------------------------
int	CMP()
{
int	size;
int	reg;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, ALL_ADDR, true);
if (error)              // if address error
  return error;         // return error code

reg = (inst >> 9) & 0x0007;

source = EV1 & size;
dest = D[reg] & size;

put (&result, dest - source, size);

/* now set the condition codes */
cc_update (N_A, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);

inc_cyc ( (size == LONG_MASK) ? 6 : 4);

return SUCCESS;

}

//------------------------------------------------
int	CMPA()
{
int	size;
int	reg;

if (inst & 0x0100)
	size = LONG_MASK;
else
	size = WORD_MASK;

int error = eff_addr(size, ALL_ADDR, true);
if (error)              // if address error
  return error;         // return error code

reg = a_reg((inst >> 9) & 0x0007);

if (size == WORD_MASK)
	sign_extend ((int)EV1, WORD_MASK, &EV1);

//source = EV1 & size;                  // bug report by max Aug 22, 2005
//dest = A[reg] & size;
//put (&result, dest - source, size);
source = EV1;
dest = A[reg];
put (&result, dest - source, LONG_MASK);

/* now set the condition codes according to the result */
// cc_update (N_A, GEN, GEN, GEN, GEN, source, dest, result, size, 0);
//cc_update (N_A, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);  // bug report by max Aug 22, 2005
cc_update (N_A, GEN, GEN, CASE_2, CASE_6, source, dest, result, LONG_MASK, 0);

inc_cyc (6);

return SUCCESS;

}

//------------------------------------------------
int	CMPI()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);	   // bad instruction format

mem_request (&PC, size, &source);

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

dest = EV1 & size;

put (&result, dest - source, size);

cc_update (N_A, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);

if (inst & 0x0038) {
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 14 : 8);
	}

return SUCCESS;

}


//------------------------------------------------
int	CMPM()          // (Ay)+,(Ax)+
{
    int size;
    int	Rx, Ry, increment=1;    // default to 1 byte

    if (decode_size(&size))
        return (BAD_INST);

    Ry = a_reg(inst & 0x07);            // source
    Rx = a_reg((inst >> 9) & 0x07);     // destination
    if (size == WORD_MASK)
        increment = 2;          // 2 bytes
    if (size == LONG_MASK)
	increment = 4;          // 4 bytes

    mem_req ( (int) A[Ry], size, &source);      // get source
    A[Ry] += increment;
    if(mem_req ( (int) A[Rx], size, &dest) != BUS_ERROR)  // get destination
    {
      A[Rx] += increment;
      put (&result, dest - source, size);
    }

    // now set the condition codes according to the result
    cc_update (N_A, GEN, GEN, CASE_2, CASE_6, source, dest, result, size, 0);
    inc_cyc ( (size == LONG_MASK) ? 20 : 12);
    return SUCCESS;
}


//------------------------------------------------
int	TST()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);    // bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

value_of (EA1, &dest, size);

/* test the dest operand and set the condition codes accordingly */
cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, dest, size, 0);

if (inst & 0x0030) {
	inc_cyc ( (size == LONG_MASK) ? 4 : 4);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 4 : 4);
	}

return SUCCESS;

}


//------------------------------------------------
int	CLR()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

source = dest = EV1 & size;

/* perform the CLR operation */
put (EA1, (int) 0, size);
value_of (EA1, &result, size);

cc_update (N_A, ZER, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0030) {
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 6 : 4);
	}

return SUCCESS;

}



//------------------------------------------------
int	EXT()
{
int	size;
int	reg;

reg = inst & 0x07;

if (inst & 0x0040)
	size = LONG_MASK;
else
	size = WORD_MASK;

source = dest = D[reg] & size;

if (size == WORD_MASK)
 D[reg] = (D[reg]&~WORD_MASK) | (D[reg] & BYTE_MASK) | (0xff00 * ((D[reg]>>7) & 0x01));
else
 D[reg] = (D[reg] & WORD_MASK) | (0xffff0000 * ((D[reg] >> 15) & 0x01));

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, D[reg], size, 0);

inc_cyc (4);

return SUCCESS;

}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE5.C
Version: 1.0

The instructions implemented in this file are the binary coded decimal
   operations:

		ABCD, SBCD, NBCD

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/





//-------------------------------------------------------
// perform the ABCD operation
int ABCD()
{
    int	Rx, Ry, carry, temp_result;

    Rx = (inst >> 9) & 0x0007;    // destination
    Ry = inst & 0x0007;           // source

    if (inst & 0x0008) // -(Ay),-(Ax) addressing mode
    {
        Rx = a_reg(Rx);
        Ry = a_reg(Ry);
        A[Ry]--;
        mem_req ((int)A[Ry], BYTE_MASK, &source);
        A[Rx]--;
        if(mem_req ((int)A[Rx], BYTE_MASK, &dest) == BUS_ERROR)
          A[Rx]++;      // Bus Error on destination does not decrement An
    }
    else	        // Dy,Dx addressing mode
    {
        source = D[Ry] & BYTE_MASK;
        dest = D[Rx] & BYTE_MASK;
    }

    // perform the ABCD operation
    result = ((SR & xbit) >> 4) + (source & 0xf) + (dest & 0xf);
    if (result > 9)
    {
        result = result - 10;
        carry = 1;
    }
    else
        carry = 0;
    temp_result = ((source >> 4) & 0xf) + ((dest >> 4) & 0xf) + carry;
    if (temp_result > 9)
    {
        temp_result = temp_result - 10;
        carry = 1;
    }
    else
        carry = 0;

    result = result + (temp_result << 4);

    if (inst & 0x0008)
        put ((int *)&memory[A[Rx]], result, (int) BYTE_MASK);
    else
        put (&D[Rx], result, (int) BYTE_MASK);
    if (carry)
        SR = SR | cbit;
    else
        SR = SR & ~cbit;

    cc_update (GEN, UND, CASE_1, UND, N_A, source, dest, result, (int) BYTE_MASK, 0);
    inc_cyc ( (inst & 0x0008) ? 18 : 6);
    return SUCCESS;
}



//-------------------------------------------------------
// perform the SUB operation
int SBCD()
{
    int Rx, Ry, borrow, temp_result;

    Rx = (inst >> 9) & 0x0007;    // destination
    Ry = inst & 0x0007;           // source

    if (inst & 0x0008)  // -(Ay),-(Ax) addressing mode
    {
        Rx = a_reg(Rx);
        Ry = a_reg(Ry);
        A[Ry]--;
        mem_req ((int)A[Ry], BYTE_MASK, &source);
        A[Rx]--;
        if(mem_req ((int)A[Rx], BYTE_MASK, &dest) == BUS_ERROR)
          A[Rx]++;      // Bus Error on destination does not decrement An
    }
    else
    {		        // Dy,Dx addressing mode
        source = D[Ry];
        dest = D[Rx];
    }

    // perform the SBCD operation
    result = (dest & 0xf) - (source & 0xf) - ((SR & xbit) >> 4);
    if (result < 0)
    {
        result = result + 10;
        borrow = 1;
    }
    else
        borrow = 0;
    temp_result = ((dest >> 4) & 0xf) - ((source >> 4) & 0xf) - borrow;
    if (temp_result < 0)
    {
        temp_result = temp_result + 10;
        borrow = 1;
    }
    else
        borrow = 0;
    result = result + (temp_result << 4);

    if (inst & 0x0008)
        put ((int *)&memory[A[Rx]], result, (int) BYTE_MASK);
    else
        put (&D[Rx], result, (int) BYTE_MASK);

    if (borrow)
        SR = SR | cbit;
    else
        SR = SR & ~cbit;

    cc_update (GEN, UND, CASE_1, UND, N_A, source, dest, result, (int) BYTE_MASK, 0);
    inc_cyc ( (inst & 0x0008) ? 18 : 6);
    return SUCCESS;
}


//-------------------------------------------------------
// perform the NBCD operation
int	NBCD()
{
  int	borrow, temp_result;

  int error = eff_addr((int)BYTE_MASK, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  dest = EV1 & BYTE_MASK;

  result = 10 - (dest & 0xf) - ((SR & xbit) >> 4);
  if (result < 10)
    borrow = 1;
  else {        // dest was 0 so 0-0 result should be 0 ck 8-10-2005
    borrow = 0;
    result = 0;
  }

  temp_result = 10 - ((dest >> 4) & 0xf) - borrow;
  if (temp_result < 10)
    borrow = 1;
  else {        // dest was 0 so 0-0 result should be 0 ck 8-10-2005
    borrow = 0;
    temp_result = 0;
  }

  result = result + (temp_result << 4);

  if (borrow)
    SR = SR | cbit;
  else
    SR = SR & ~cbit;

  put (EA1, result, (int) BYTE_MASK);
  cc_update (GEN, UND, CASE_1, UND, N_A, source, dest, result, (int) BYTE_MASK, 0);
  inc_cyc ( (inst & 0x0030) ? 8 : 6);
  return SUCCESS;
}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE6.C
Version: 1.0

The instructions implemented in this file are the logical arithmetic
   operations:

		AND, ANDI, ANDI_TO_CCR, ANDI_TO_SR, OR, ORI, ORI_TO_CCR,
		ORI_TO_SR, EOR, EORI, EORI_TO_CCR, EORI_TO_SR, NOT

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/





int	AND()
{
int	addr_modes_mask, reg;
int	size;

addr_modes_mask = (inst & 0x0100) ? MEM_ALT_ADDR : DATA_ADDR;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, addr_modes_mask, true);
if (error)              // if address error
  return error;         // return error code

reg = (inst >> 9) & 0x0007;

if (inst & 0x0100)
	{
	source = D[reg] & size;
	dest = EV1 & size;
	put (EA1, dest & source, size);
	value_of (EA1, &result, size);
	}
else
	{
	source = EV1 & size;
	dest = D[reg] & size;
	put (&D[reg], dest & source, size);
	result = D[reg] & size;
	}

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0100) 
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
else {
	if (size == LONG_MASK) {
		if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
			inc_cyc (8);
		else
			inc_cyc (6);
		}
	else {
		inc_cyc (4);
		}
	}

return SUCCESS;

}



int	ANDI()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);			/* bad instruction format */

mem_request (&PC, size, &source);

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

dest = EV1 & size;

put (EA1, source & dest, size);
value_of (EA1, &result, size);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0038)
	inc_cyc ( (size == LONG_MASK) ? 20 : 12);
else
	inc_cyc ( (size == LONG_MASK) ? 16 : 8);

return SUCCESS;

}


int	ANDI_TO_CCR()
{
int	temp;

mem_request (&PC, (int) WORD_MASK, &temp);

SR &= temp | 0xff00;

inc_cyc (20);

return SUCCESS;

}


int	ANDI_TO_SR()
{
int	temp;

if (!(SR & sbit))
	return (NO_PRIVILEGE);

mem_request (&PC, (int) WORD_MASK, &temp);
SR &= temp;

inc_cyc (20);

return SUCCESS;

}




int	OR()
{
int	size;
int	mask, reg;

mask = (inst & 0x0100) ? MEM_ALT_ADDR : DATA_ADDR;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, mask, true);
if (error)              // if address error
  return error;         // return error code

reg = (inst >> 9) & 0x0007;

if (inst & 0x0100)
	{
	source = D[reg] & size;
	dest = EV1 & size;
	put (EA1, source | dest, size);
	value_of (EA1, &result, size);
	}
else
	{
	source = EV1 & size;
	dest = D[reg] & size;
	put (&D[reg], source | dest, size);
	result = D[reg] & size;
	}

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0100) 
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
else {
	if (size == LONG_MASK) {
		if ( (!(inst & 0x0030)) || ((inst & 0x003f) == 0x003c) )
			inc_cyc (8);
		else
			inc_cyc (6);
		}
	else 
		inc_cyc (4);
	}

return SUCCESS;

}



//---------------------------------------------------------------------------
int	ORI()
{
  int	size;
  int error;

  if (decode_size(&size))
    return (BAD_INST);			// bad instruction format

  mem_request (&PC, size, &source);

  error = eff_addr (size, DATA_ALT_ADDR, true);
  if (error)
    return (error);			// return error code

  dest = EV1 & size;

  put (EA1, source | dest, size);
  value_of (EA1, &result, size);

  cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

  if (inst & 0x0038) {
          inc_cyc ( (size == LONG_MASK) ? 20 : 12);
          }
  else {
          inc_cyc ( (size == LONG_MASK) ? 16 : 8);
          }

  return SUCCESS;

}


int	ORI_TO_CCR()
{
int	temp;

mem_request (&PC, (int) WORD_MASK, &temp);

SR |= temp;

inc_cyc (20);

return SUCCESS;

}


int	ORI_TO_SR()
{
int	temp;

if (!(SR & sbit))
	return (NO_PRIVILEGE);

mem_request (&PC, (int) WORD_MASK, &temp);
SR |= temp;

inc_cyc (20);

return SUCCESS;

}



int	EOR()
{
int	size;
int	reg;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

reg = (inst >> 9) & 0x0007;

source = D[reg] & size;
dest = EV1 & size;

put (EA1, EV1 ^ D[reg], size);
value_of (EA1, &result, size);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0038)
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
else
	inc_cyc ( (size == LONG_MASK) ? 8 : 4);

return SUCCESS;

}



int	EORI()
{
int	size;
int	data;

if (decode_size(&size))
  return (BAD_INST);	       // bad instruction format

mem_request (&PC, size, &source);

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

dest = EV1 & size;

put (EA1, source ^ dest, size);
value_of (EA1, &result, size);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0038) {
	inc_cyc ( (size == LONG_MASK) ? 20 : 12);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 16 : 8);
	}

return SUCCESS;

}


int	EORI_TO_CCR()
{
int	temp;

mem_request (&PC, (int) WORD_MASK, &temp);

SR ^= temp;

inc_cyc (20);

return SUCCESS;

}


int	EORI_TO_SR()
{
int	temp;

if (!(SR & sbit))
	return (NO_PRIVILEGE);

mem_request (&PC, (int) WORD_MASK, &temp);
SR ^= temp;

inc_cyc (20);

return SUCCESS;

}


int	NOT()
{
int	size;

if (decode_size(&size))
  return (BAD_INST);	// bad instruction format

int error = eff_addr(size, DATA_ALT_ADDR, true);
if (error)              // if address error
  return error;         // return error code

source = dest = EV1 & size;

/* perform the NOT operation */
put (EA1, ~dest, size);
value_of (EA1, &result, size);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, result, size, 0);

if (inst & 0x0030) {
	inc_cyc ( (size == LONG_MASK) ? 12 : 8);
	}
else {
	inc_cyc ( (size == LONG_MASK) ? 6 : 4);
	}

return SUCCESS;

}


/***************************** 68000 SIMULATOR ****************************

File Name: CODE7.C
Version: 1.0

The instructions implemented in this file are shift and rotate operations:

		SHIFT_ROT (ASL, ASR, LSL, LSR, ROL, ROR, ROXL, ROXR), SWAP,
		BIT_OP (BCHG, BCLR, BSET, BTST), TAS
                BIT_FIELD (BFCHG, BFCLR, BFEXTS, BFEXTU, BFFFO, BFINS, BFSET, BFTST)

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/




int	SHIFT_ROT()
{
  int	size;
  int	reg, count_reg, shift_count, shift_size, shift_result, type, counter, msb;
  int	direction, temp_bit, temp_bit_2, carry, xflag;

  if ((inst & 0xc0) == 0xc0) {
    int error = eff_addr((int)WORD_MASK, MEM_ALT_ADDR, true);
    if (error)              // if address error
      return error;         // return error code

    size = WORD_MASK;
    shift_count = 1;
    source = dest = EV1 & size;
    type = (inst & 0x600) >> 9;
    inc_cyc (8);
  } else {
    if (decode_size(&size))
      return (BAD_INST);                // bad instruction format
    if (inst & 0x20)
       shift_count = (unsigned(D[(inst >> 9) & 0x7]) & size) % 64;
    else {                              // #immediate shift count
      shift_count = (inst >> 9) & 0x7;
      if (shift_count == 0)             // #immediate shift count of 0 is equal to 8
	    shift_count = 8;
    }
    reg = inst & 7;
    source = dest = D[reg] & size;
    type = (inst & 0x18) >> 3;
    EA1 = &D[reg];
    value_of (EA1, &EV1, size);
    if (size == LONG_MASK)
      inc_cyc (8 + 2 * shift_count);
    else
      inc_cyc (6 + 2 * shift_count);
  }
  direction = inst & 0x100;
  if (size == LONG_MASK)
    shift_size = 31;
  else if (size == WORD_MASK)
    shift_size = 15;
  else
    shift_size = 7;

  if (shift_count == 0)	{               // if shift count is 0
    if (type == 2)                      // if ROXL or ROXR
      cc_update (N_A, GEN, GEN, ZER, CASE_1,
                 source, dest, EV1, size, shift_count);
    else                                // all others
      cc_update (N_A, GEN, GEN, ZER, ZER,
		 source, dest, EV1, size, shift_count);
  }
  else {                                // else shift count NOT zero
    switch (type) {
      case 0 :                          // Arithmetic shift
       if (direction) {		        // if ASL
        if (shift_count >= 32) // 68000 does modulo 64 shift, c++ does modulo 32
          shift_result = 0;
        else
          shift_result = (EV1 & size) << shift_count;
          put (EA1, shift_result, size);
	  value_of (EA1, &EV1, size);
	  cc_update (GEN, GEN, GEN, CASE_4, CASE_9,     // CK 5-2012
		     source, dest, EV1, size, shift_count);
	} else {                        // else ASR
	  // do the shift replicating the most significant bit
	  if ((EV1 >> shift_size) & 1)
	    temp_bit = 1;
	  else
	    temp_bit = 0;
	  for (counter = 1; counter <= shift_count; counter++) {
	    put (EA1, (EV1 & size) >> 1, size);
	    value_of (EA1, &EV1, size);
	    if (temp_bit)
	      put (EA1, EV1 | (1 << shift_size), size);
	    else
	      put (EA1, EV1 & (~(1 << shift_size)), size);
	    value_of (EA1, &EV1, size);
	  }
	  cc_update (GEN, GEN, GEN, ZER, CASE_7,
	             source, dest, EV1, size, shift_count);
        }
        break;
      case 1 :                          // Logical shift
        if (direction) {		// if LSL
          if (shift_count >= 32)        // 68000 does modulo 64 shift, c++ does modulo 32
            shift_result = 0;
          else
            shift_result = EV1 << shift_count;
          put (EA1, shift_result, size);
          value_of (EA1, &EV1, size);
	  cc_update (GEN, GEN, GEN, ZER, CASE_9,        // CK 5-2012
	             source, dest, EV1, size, shift_count);
	} else {		        // else LSR
          if (shift_count >= 32)        // 68000 does modulo 64 shift, c++ does modulo 32
            shift_result = 0;
          else
            shift_result = (unsigned)(EV1 & size) >> shift_count;
	  put (EA1, shift_result, size);
	  value_of (EA1, &EV1, size);
	  cc_update (GEN, GEN, GEN, ZER, CASE_8,        // ck 5-2012
	             source, dest, EV1, size, shift_count);
	}
        break;
      case 2 :                          // Rotate with extend
        // Modified 12-2012 by CK. Incorporated code from the UAE emulator.
        if(shift_size == 7) {
          if(shift_count >= 36) shift_count -= 36;
          if(shift_count >= 18) shift_count -= 18;
          if(shift_count >= 9) shift_count -= 9;
        } else if(shift_size == 15) {
          if(shift_count >= 34) shift_count -= 34;
          if(shift_count >= 17) shift_count -= 17;
        } else
          if(shift_count >= 33) shift_count -= 33;
        if (direction) {		// if ROXL
          xflag = (SR & xbit) >> 4;
	  for (counter = 1; counter <= shift_count; counter++) {
	    carry = (EV1 >> shift_size) & 1;
            EV1 <<= 1;
            if(xflag) EV1 |= 1;
            xflag = carry;
          }
          put (EA1, (EV1 & size), size);
	  value_of (EA1, &EV1, size);
	  if (xflag)
            SR = SR | xbit;
	  else
	    SR = SR & ~xbit;
	  cc_update (N_A, GEN, GEN, ZER, CASE_1,
	             source, dest, EV1, size, shift_count);
	} else {                        // else ROXR
          uint cmask = 1 << shift_size;
          xflag = (SR & xbit) >> 4;
	  for (counter = 1; counter <= shift_count; counter++) {
	    carry = EV1 & 1;
            EV1 = (unsigned)EV1 >> 1;
	    if(xflag) EV1 |= cmask;
            xflag = carry;
	  }
          put (EA1, (EV1 & size), size);
	  value_of (EA1, &EV1, size);
	  if (xflag)
            SR = SR | xbit;
	  else
	    SR = SR & ~xbit;
	  cc_update (N_A, GEN, GEN, ZER, CASE_1,
	             source, dest, EV1, size, shift_count);
        }
        break;
      case 3 : 	                        // Rotate
	if (direction) {	        // if ROL
	  for (counter = 1; counter <= shift_count; counter++) {
	    temp_bit = (EV1 >> shift_size) & 1;
	    put (EA1, (EV1 & size) << 1, size);
	    value_of (EA1, &EV1, size);
	    if (temp_bit)
	      put (EA1, EV1 | 1, size);
	    else
	      put (EA1, EV1 & ~1, size);
	    value_of (EA1, &EV1, size);
	  }
	  cc_update (N_A, GEN, GEN, ZER, CASE_3,
	             source, dest, EV1, size, shift_count);
        } else {		                // else ROR
	  for (counter = 1; counter <= shift_count; counter++) {
	    temp_bit = EV1 & 1;
	    put (EA1, (EV1 & size) >> 1, size);
	    value_of (EA1, &EV1, size);
	    if (temp_bit)
	      put (EA1, EV1 | (1 << shift_size), size);
	    else
	      put (EA1, EV1 & (~(1 << shift_size)), size);
	    value_of (EA1, &EV1, size);
	  }
	  cc_update (N_A, GEN, GEN, ZER, CASE_2,
	             source, dest, EV1, size, shift_count);
        }
        break;
    }
  }
  return SUCCESS;
}


//-------------------------------------------------------------------------
int	SWAP()
{
int	reg;

reg = inst & 0x07;

/* perform the SWAP operation */
D[reg] = ((D[reg] & WORD_MASK) * 0x10000) | ((D[reg] & 0xffff0000) / 0x10000);

cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, D[reg], LONG_MASK, 0);

inc_cyc (4);

return SUCCESS;

}

//----------------------------------------------------------------------------
// BIT_OP (BCHG, BCLR, BSET, BTST)

int	BIT_OP()
{
  int	reg, mem_reg;
  unsigned int	size, bit_no;

  if (inst & 0x100)
    bit_no = D[(inst >> 9) & 0x07];
  else	{
    mem_request (&PC, (int)WORD_MASK, (int*)&bit_no); // get bit_no from instruction
    bit_no = bit_no & 0xff;
  }
  mem_reg = (inst & 0x38);

  if (mem_reg) {
    bit_no = bit_no % 8;
    size = BYTE_MASK;
  } else {
    bit_no = bit_no % 32;
    size = LONG_MASK;
  }

  int error = eff_addr(size, DATA_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  if ((EV1 >> bit_no) & 1)
    SR = SR & (~zbit);
  else
    SR = SR | zbit;

  switch ((inst >> 6) & 0x3) {
    case 0 : 			/* perform a bit test operation */
      if (mem_reg)
	inc_cyc (4);
      else
	inc_cyc (6);
      break;
    case 1 : 			/* perform a bit change operation */
      if ((EV1 >> bit_no) & 1)
	put (EA1, *EA1 & (~(1 << bit_no)), size);
      else
	put (EA1, *EA1 | (1 << bit_no), size);
      inc_cyc (8);
      break;
    case 2 : /* perform a bit clear operation */
      put (EA1, *EA1 & (~(1 << bit_no)), size);
      if (mem_reg)
	inc_cyc (8);
      else
	inc_cyc (10);
      break;
    case 3 : /* perform a bit set operation */
      put (EA1, *EA1 | (1 << bit_no), size);
      inc_cyc (8);
      break;
  }

  if (mem_reg)
    inc_cyc (4);

  return SUCCESS;
}


//--------------------------------------------------------------------------

int	TAS()
{
  int error = eff_addr((int)BYTE_MASK, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  /* perform the TAS operation */
  /* first set the condition codes according to *EA1 */
  cc_update (N_A, GEN, GEN, ZER, ZER, source, dest, *EA1, (int) BYTE_MASK, 0);

  /* then set the high order bit of the *EA1 byte */
  put (EA1, EV1 | 0x80, (int) BYTE_MASK);

  inc_cyc ((inst & 0x30) ? 10 : 4);

  return SUCCESS;
}

//--------------------------------------------------------------------------
// Simulates the bit field instructions. This code is patterned after the
// 68020 simulator code used in the UAE (Unix Amiga Emulator)
int	BIT_FIELD()
{
  int	extra, bf0, bf1, bf2, bf3, bf4;
  int width, destAddr, error = SUCCESS;
  int x_bit, n_bit, z_bit, v_bit, c_bit;
  uint offset, tmp;
  const int BFTST = 0, BFEXTU = 1, BFCHG = 2, BFEXTS = 3, BFCLR = 4, BFFF0 = 5;
  const int BFSET = 6, BFINS = 7;
  int cycles;

  if (!bitfield)                        // if bit field instructions not enabled
    return (BAD_INST);                  // bad instruction format

  mem_request(&PC, (int) WORD_MASK, &extra);
  if (extra & 0x800)
    offset = D[(extra >> 6) & 0x07];
  else
    offset = (extra >> 6) & 0x1f;

  if (extra & 0x20)
    width = ((D[(extra & 7)] -1) & 0x1f) + 1;
  else
    width = ((extra - 1) & 0x1f) + 1;

  if ((inst & 0x0038) == 0) {    // if Mode 000
    tmp = D[inst & 7] << (offset & 0x1f);
    cycles = 7;
  } else {
    error = eff_addr((int)BYTE_MASK, CONTROL_ADDR, true);
    if (error)              // if address error
      return error;         // return error code
    destAddr = (int) ( (int)EA1 - (int)&memory[0]);  // destination address
    destAddr += (offset >> 3) | (offset & 0x80000000 ? ~0x1fffffff : 0);  // add offset
    error = mem_req (destAddr, (int) BYTE_MASK, &bf0);  // get 5 bytes from memory
    if (error)
      return error;
    error = mem_req (destAddr+1, (int) BYTE_MASK, &bf1);
    if (error)
      return error;
    error = mem_req (destAddr+2, (int) BYTE_MASK, &bf2);
    if (error)
      return error;
    error = mem_req (destAddr+3, (int) BYTE_MASK, &bf3);
    if (error)
      return error;
    error = mem_req (destAddr+4, (int) BYTE_MASK, &bf4);
    if (error)
      return error;
    bf0 = bf0 << 24 | bf1 << 16 | bf2 << 8 | bf3;
    tmp = (bf0 << (offset & 7)) | (bf4 >> (8 - (offset & 7))); // 32 bits of potential data
    if (((offset & 7) + width) > 32)
      cycles = 16;
    else
      cycles = 12;
  }
  tmp >>= (32 - width);                         // width determines how many bits to use
  x_bit = SR & xbit;                            // set condition codes
  n_bit = (tmp & (1 << (width-1)) ? 1 : 0);
  z_bit = (tmp == 0);
  v_bit = 0;
  c_bit = 0;

  switch ((inst >> 8) & 0x7) {
    case BFTST:
      break;
    case BFEXTU:
      D[(extra >> 12) & 7] = tmp;
      if (cycles == 7)
        cycles = 8;
      else if (cycles == 12)
        cycles = 13;
      else
        cycles = 18;
      break;
    case BFCHG:
      tmp = ~tmp;
      if (cycles == 7)
        cycles = 12;
      else if (cycles == 12)
        cycles = 16;
      else
        cycles = 24;
      break;
    case BFEXTS:
      if (n_bit)
        tmp |= width == 32 ? 0 : (-1 << width);
      D[(extra >> 12) & 7] = tmp;
      if (cycles == 7)
        cycles = 8;
      else if (cycles == 12)
        cycles = 13;
      else
        cycles = 18;
      break;
    case BFCLR:
      tmp = 0;
      if (cycles == 7)
        cycles = 12;
      else if (cycles == 12)
        cycles = 16;
      else
        cycles = 24;
      break;
    case BFFF0:
      { uint mask = 1 << (width-1);
        while (mask) {
          if (tmp & mask)
            break;
          mask >>= 1;
          offset++;
        }
      }
      D[(extra >> 12) & 7] = offset;
      if (cycles == 7)
        cycles = 18;
      else if (cycles == 12)
        cycles = 24;
      else
        cycles = 32;
      break;
    case BFSET:
      tmp = 0xffffffff;
      if (cycles == 7)
        cycles = 12;
      else if (cycles == 12)
        cycles = 16;
      else
        cycles = 24;
      break;
    case BFINS:
      tmp = D[(extra >> 12) & 7];
      n_bit = (tmp & (1 << (width - 1)) ? 1 : 0);
      z_bit = (tmp == 0) ? 1 : 0;
      if (cycles == 7)
        cycles = 10;
      else if (cycles == 12)
        cycles = 15;
      else
        cycles = 21;
      break;
  }
  inc_cyc(cycles);
  
  // set SR according to results
  SR = SR & 0xffe0;		 		// clear the condition codes
  if (x_bit) SR = SR | xbit;
  if (n_bit) SR = SR | nbit;
  if (z_bit) SR = SR | zbit;
  if (v_bit) SR = SR | vbit;
  if (c_bit) SR = SR | cbit;

  switch ((inst >> 8) & 0x7) {
    case BFCHG: case BFCLR: case BFSET: case BFINS:
      tmp <<= (32 - width);
      if ((inst & 0x0038) == 0) {               // if ea is data register
        D[inst & 7] = (D[inst & 7] & ((offset & 0x1f) == 0 ? 0 :
          (0xffffffff << (32 - (offset & 0x1f))))) |
          (tmp >> (offset & 0x1f)) |
          (((offset & 0x1f) + width) >= 32 ? 0 :
          (D[inst & 7] & ((uint)0xffffffff >> ((offset & 0x1f) + width))));
      } else {
        bf0 = (bf0 & (0xff000000 << (8 - (offset & 7)))) |
          (tmp >> (offset & 7)) |
          (((offset & 7) + width) >= 32 ? 0 :
           (bf0 & ((uint)0xffffffff >> ((offset & 7) + width))));
        mem_put(bf0 >> 24, destAddr,   (int)BYTE_MASK);
        mem_put(bf0 >> 16, destAddr+1, (int)BYTE_MASK);
        mem_put(bf0 >> 8,  destAddr+2, (int)BYTE_MASK);
        mem_put(bf0,       destAddr+3, (int)BYTE_MASK);
        if (((offset & 7) + width) > 32) {
          bf4 = (bf4 & (0xff >> (width - 32 + (offset & 7)))) |
                (tmp << (8 - (offset & 7)));
          mem_put(bf1, destAddr+4, (int)BYTE_MASK);
        }
      }
  }
  return error;
}



/***************************** 68000 SIMULATOR ****************************

File Name: CODE8.C
Version: 1.0

The instructions implemented in this file are the program control operations:

		Bcc, DBcc, Scc, BRA, BSR, JMP, JSR, RTE, RTR, RTS, NOP

   Modified by: Charles Kelly
                www.easy68k.com

***************************************************************************/




//-------------------------------------------------------------------------
// Branch on Condition Code (not just Carry Clear)
int BCC()
{
  int	displacement;
  int	condition;

  displacement = inst & 0xff;
  if (displacement == 0) {
    mem_request (&PC, (int) WORD_MASK, &displacement);
    from_2s_comp (displacement, (int) WORD_MASK, &displacement);
  } else
    from_2s_comp (displacement, (int) BYTE_MASK, &displacement);

  condition = (inst >> 8) & 0x0f;

  // perform the BCC operation
  if (check_condition (condition))      // If branch taken
  {
    PC = OLD_PC + displacement + 2;
    // displacement is relative to the end of the instruction word
    inc_cyc (10);
  }
  else                                  // Else, branch not taken
    inc_cyc ((inst & 0xff) ? 8 : 12);   // if short branch inc_cyc(8)

  return SUCCESS;
}

//-------------------------------------------------------------------------
// DBcc
// ck. Fixed bug, DBcc did not exit loop and was modifying the upper word
//     of the data register.
int DBCC()
{
  int	displacement;
  int	reg;

  mem_request(&PC, (int) WORD_MASK, &displacement);
  from_2s_comp (displacement, (int) WORD_MASK, &displacement);
  reg = inst & 0x07;

  // perform the DBCC operation
  if (check_condition ((inst >> 8) & 0x0f))
    inc_cyc (12);
  else {
    D[reg] = (D[reg] & ~WORD_MASK) | ((D[reg] - 1) & 0xFFFF);
    if ((D[reg] & 0xffff) == 0xFFFF)
      inc_cyc (14);
    else {
      inc_cyc (10);
      // displacement is relative to the end of the instruction word
      PC = OLD_PC + displacement + 2;
    }
  }

  return SUCCESS;
}


int	SCC()
{
  int	condition;

  int error = eff_addr((int)BYTE_MASK, DATA_ALT_ADDR, true);
  if (error)              // if address error
    return error;         // return error code

  /* perform the SCC operation */
  condition = (inst >> 8) & 0x0f;
  if (check_condition (condition))
    put (EA1, (int) BYTE_MASK, (int) BYTE_MASK);
  else
    put (EA1, (int) 0, (int) BYTE_MASK);

  if ((inst & 0x0030) == 0)
    inc_cyc (check_condition (condition) ? 6 : 4);
  else
    inc_cyc (8);

  return SUCCESS;
}


//-------------------------------------------------------------------------
// BRA
int BRA()
{
  int	displacement;

  displacement = inst & 0xff;
  if (displacement == 0) {
    mem_request (&PC, (int) WORD_MASK, &displacement);
    from_2s_comp (displacement, (int) WORD_MASK, &displacement);
  } else
    from_2s_comp (displacement, (int) BYTE_MASK, &displacement);

  // perform the BRA operation
  PC = OLD_PC + displacement + 2;
  // displacement is relative to the end of the instructin word

  inc_cyc (10);
  return SUCCESS;
}



int	BSR()
{
  int	displacement;

  displacement = inst & 0xff;
  if (displacement == 0) {
    mem_request (&PC, (int) WORD_MASK, &displacement);
    from_2s_comp (displacement, (int) WORD_MASK, &displacement);
  } else
    from_2s_comp (displacement, (int) BYTE_MASK, &displacement);

  // perform the BSR operation
  A[a_reg(7)] -= 4;
  put ((int *) &memory[A[a_reg(7)]], PC, LONG_MASK);

  // set address to stop program execution if user selects "Step Over"
  if (sstep && stepToAddr == 0) {  // if "Step Over" mode
    trace = false;              // do not trace through subroutine
    stepToAddr = PC;
  }

  PC = OLD_PC + displacement + 2;
  // displacement is relative to the end of the instruction word

  inc_cyc (18);
  return SUCCESS;
}



int	JMP()
{
  int error = eff_addr((int)WORD_MASK, CONTROL_ADDR, false);
  if (error)              // if address error
    return error;         // return error code

  /* perform the JMP operation */
  PC = (int) ((int)EA1 - (int)&memory[0]);

  switch (eff_addr_code (inst, 0)) {
	case 0x02 : inc_cyc (8);
	            break;
	case 0x05 : inc_cyc (10);
	            break;
	case 0x06 : inc_cyc (14);
	            break;
	case 0x07 : inc_cyc (10);
	            break;
	case 0x08 : inc_cyc (12);
	            break;
	case 0x09 : inc_cyc (10);
	            break;
	case 0x0a : inc_cyc (14);
	            break;
	default   : break;
	}

  return SUCCESS;
}




int	JSR()
{
  int error = eff_addr((int)WORD_MASK, CONTROL_ADDR, false);
  if (error)              // if address error
    return error;         // return error code

  // push the longword address immediately following PC on the system stack
  // then change the PC
  A[a_reg(7)] -= 4;
  put ((int *)&memory[A[a_reg(7)]], PC, LONG_MASK);

  // set address to stop program execution if user selects "Step Over"
  if (sstep && stepToAddr == 0) {  // if "Step Over" mode
    trace = false;              // do not trace through subroutine
    stepToAddr = PC;
  }

  PC = (int) ((int)EA1 - (int)&memory[0]);

  switch (eff_addr_code (inst, 0)) {
	case 0x02 : inc_cyc (16);
	            break;
	case 0x05 : inc_cyc (18);
	            break;
	case 0x06 : inc_cyc (22);
	            break;
	case 0x07 : inc_cyc (18);
	            break;
	case 0x08 : inc_cyc (20);
	            break;
	case 0x09 : inc_cyc (18);
	            break;
	case 0x0a : inc_cyc (22);
	            break;
	default   : break;
	}

  return SUCCESS;

}


int	RTE()
{
int	temp;

if (!(SR & sbit))
	return (NO_PRIVILEGE);

mem_request (&A[8], (int) WORD_MASK, &temp);
SR = temp & WORD_MASK;
mem_request (&A[8], LONG_MASK, &PC);

inc_cyc (20);

return SUCCESS;

}



int	RTR()
{
int	temp;

mem_request (&A[a_reg(7)], (int) BYTE_MASK, &temp);
SR = (SR & 0xff00) | (temp & 0xff);

mem_request (&A[a_reg(7)], LONG_MASK, &PC);

inc_cyc (20);

return SUCCESS;

}



int	RTS()
{

mem_request (&A[a_reg(7)], LONG_MASK, &PC);

inc_cyc (16);

return SUCCESS;

}



int	NOP()
{

inc_cyc (4);

return SUCCESS;

}


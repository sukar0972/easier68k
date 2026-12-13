* Compute N! with a subroutine and print the result
        ORG     $1000
START   MOVE.W  #5,D0           ; N
        BSR     FACT            ; D1 = N!
        LEA     MSG,A1
        MOVEQ   #14,D0          ; print the label
        TRAP    #15
        MOVEQ   #3,D0           ; print D1 as a number
        TRAP    #15
        SIMHALT

* FACT: D0.W = N in, D1.L = N! out
FACT    MOVEQ   #1,D1
LOOP    MULU.W  D0,D1
        SUBQ.W  #1,D0
        BNE     LOOP
        RTS

MSG     DC.B    '5! = ',0
        END     START

* Wait for hardware interrupt 1 (autovector $64); the handler sets D7. Needs exceptions on.
        ORG     $1000
START   MOVE.L  #HANDLER,$64
        MOVE.W  #$2000,SR
WAIT    TST.B   D7
        BEQ     WAIT
        SIMHALT
HANDLER MOVEQ   #1,D7
        RTE
        END     START

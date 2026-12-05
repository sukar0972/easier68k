* Wait for a key (TRAP #15 task 7), then read it into D1 (task 5).
        ORG     $1000
START   MOVEQ   #7,D0
WAIT    TRAP    #15
        TST.B   D1
        BEQ     WAIT
        MOVEQ   #5,D0
        TRAP    #15
        SIMHALT
        END     START

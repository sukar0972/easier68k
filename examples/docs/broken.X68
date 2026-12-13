* Two mistakes for the assembler to find
        ORG     $1000
START   MOVE.Q  #5,D0
        ADD.L   D1,D0
        BRA     FINISH
        SIMHALT
        END     START

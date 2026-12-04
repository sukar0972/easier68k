* Switch the output window to full screen (TRAP #15 task 33, D1 = 2).
        ORG     $1000
START   MOVE.L  #2,D1
        MOVEQ   #33,D0
        TRAP    #15
        SIMHALT
        END     START

* Read the mouse once (TRAP #15 task 61, D1.B = 0): D1 = y << 16 | x on the graphics canvas.
        ORG     $1000
START   MOVEQ   #0,D1
        MOVEQ   #61,D0
        TRAP    #15
        SIMHALT
        END     START

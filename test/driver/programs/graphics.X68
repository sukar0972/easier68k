* Draw a filled rectangle: TRAP #15 tasks 80 (pen colour) and 87 (filled rectangle).
        ORG     $1000
START   MOVE.L  #$0000FF00,D1
        MOVEQ   #80,D0
        TRAP    #15
        MOVE.W  #10,D1
        MOVE.W  #10,D2
        MOVE.W  #100,D3
        MOVE.W  #60,D4
        MOVEQ   #87,D0
        TRAP    #15
        SIMHALT
        END     START

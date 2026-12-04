* Create OUT.BIN with TRAP #15 file tasks 52 (new), 54 (write) and 56 (close).
        ORG     $1000
START   LEA     NAME,A1
        MOVEQ   #52,D0
        TRAP    #15
        LEA     DATA,A1
        MOVEQ   #3,D2
        MOVEQ   #54,D0
        TRAP    #15
        MOVEQ   #56,D0
        TRAP    #15
        SIMHALT
NAME    DC.B    'OUT.BIN',0
DATA    DC.B    'XYZ'
        END     START

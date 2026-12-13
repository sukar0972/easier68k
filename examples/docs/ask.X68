* Read a number, double it, print it
        ORG     $1000
START   LEA     PROMPT,A1
        MOVEQ   #14,D0
        TRAP    #15
        MOVEQ   #4,D0           ; read a number into D1
        TRAP    #15
        ADD.L   D1,D1
        LEA     ANSWER,A1
        MOVEQ   #14,D0
        TRAP    #15
        MOVEQ   #3,D0
        TRAP    #15
        SIMHALT
PROMPT  DC.B    'Enter a number: ',0
ANSWER  DC.B    'Doubled: ',0
        END     START

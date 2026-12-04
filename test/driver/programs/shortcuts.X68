* Turn the IDE's simulator shortcuts off (TRAP #15 task 24, D1 = 1), then spin.
        ORG     $1000
START   MOVEQ   #1,D1
        MOVEQ   #24,D0
        TRAP    #15
LOOP    BRA     LOOP
        END     START

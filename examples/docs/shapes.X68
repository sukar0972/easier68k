* Draw a few shapes with TRAP #15 graphics tasks
        ORG     $1000
START   MOVE.L  #$00986F23,D1   ; colours are $00BBGGRR
        MOVEQ   #81,D0          ; fill colour
        TRAP    #15
        MOVEQ   #80,D0          ; pen colour
        TRAP    #15
        MOVE.W  #40,D1          ; left, top, right, bottom
        MOVE.W  #40,D2
        MOVE.W  #240,D3
        MOVE.W  #160,D4
        MOVEQ   #87,D0          ; filled rectangle
        TRAP    #15
        MOVE.L  #$0000B7FF,D1
        MOVEQ   #81,D0
        TRAP    #15
        MOVEQ   #80,D0
        TRAP    #15
        MOVE.W  #280,D1
        MOVE.W  #40,D2
        MOVE.W  #400,D3
        MOVE.W  #160,D4
        MOVEQ   #88,D0          ; filled ellipse
        TRAP    #15
        MOVE.L  #$00489857,D1
        MOVEQ   #80,D0
        TRAP    #15
        MOVE.W  #40,D1
        MOVE.W  #200,D2
        MOVE.W  #400,D3
        MOVE.W  #200,D4
        MOVEQ   #84,D0          ; line
        TRAP    #15
        SIMHALT
        END     START

* Copy the toggle switches ($E00012) to the LEDs ($E00010).
        ORG     $1000
START   MOVE.B  $E00012,D1
        MOVE.B  D1,$E00010
        SIMHALT
        END     START

* Write segment masks to the first two seven-segment digits ($E00000, $E00002).
        ORG     $1000
START   MOVE.B  #$06,$E00000
        MOVE.B  #$5B,$E00002
        SIMHALT
        END     START

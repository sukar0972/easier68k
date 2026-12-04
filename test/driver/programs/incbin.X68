* Include the project data file data.bin at BLOB.
        ORG     $1000
START   SIMHALT
BLOB    INCBIN  'data.bin'
        END     START

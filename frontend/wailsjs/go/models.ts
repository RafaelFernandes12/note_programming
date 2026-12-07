export namespace jupyter {
	
	export class Cell {
	    id: string;
	    cell_type: string;
	    source: string;
	    metadata: Record<string, any>;
	    outputs?: number[][];
	    execution_count?: number;
	
	    static createFrom(source: any = {}) {
	        return new Cell(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.cell_type = source["cell_type"];
	        this.source = source["source"];
	        this.metadata = source["metadata"];
	        this.outputs = source["outputs"];
	        this.execution_count = source["execution_count"];
	    }
	}

}


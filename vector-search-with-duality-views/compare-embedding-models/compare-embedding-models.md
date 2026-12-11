# Lab 3: Compare Embedding Models on the Same Movie Data

## Introduction

Your movie rows already contain an E5-small vector in a relational column. Now add an E5-base vector inside the JSON column and create a function-based HNSW index over it. The movie identifiers, title, and year remain relational. Both embeddings come from the same summary.

Multiple models help when applications need different representations of the same data or when a team wants to migrate gradually. A multilingual model can support discovery across languages, while a domain-tuned model may suit specialized questions. Each model needs its own embeddings and index. More dimensions do not guarantee better relevance; compare results with questions that reflect your application.

This lab provides E5-small and E5-base for a consistent learning experience. E5-small produces 384-dimensional vectors; E5-base produces 768-dimensional vectors. You will keep both models available while comparing relational vector storage with JSON vector storage.

Estimated Time: 20 minutes

### Objectives

- Load the multilingual E5-base model prepared in Get Ready.
- Add E5-base embeddings to the JSON attributes of existing movies.
- Verify the stored vectors against the model's output dimensions.
- Create a function-based HNSW index over a JSON vector expression.
- Compare semantic results and apply relational and JSON filters.

## Task 1: Load multilingual E5-base

1. Load the model using the E5-base PAR URL created in Get Ready.

    ```sql
    <copy>
    BEGIN
      DBMS_VECTOR.LOAD_ONNX_MODEL_CLOUD(
        model_name => 'MULTILINGUAL_E5_BASE',
        credential => NULL,
        uri        => '<multilingual-e5-base-onnx-model-url>'
      );
    END;
    /
    </copy>
    ```

    Replace `<multilingual-e5-base-onnx-model-url>` with the PAR URL for the extracted ONNX file.

## Task 2: Check the E5-base model dimensions

1. Check the output dimension before generating the movie embeddings.

    ```sql
    <copy>
    SELECT VECTOR_DIMS(
             VECTOR_EMBEDDING(
               MULTILINGUAL_E5_BASE
               USING 'dimension check' AS data
             )
           ) AS model_dimensions
    FROM dual;
    </copy>
    ```

    Confirm that the model returns `768`. The JSON field will hold vectors with these dimensions. The existing relational `EMBEDDING_E5_SMALL` column remains available for E5-small searches.

## Task 3: Populate and index the JSON embeddings

1. Add an E5-base embedding to each movie's JSON attributes.

    ```sql
    <copy>
    UPDATE movies
    SET data = JSON_TRANSFORM(
                 data,
                 SET '$.embedding_e5_base' = JSON_SCALAR(
                   VECTOR_EMBEDDING(
                     MULTILINGUAL_E5_BASE
                     USING JSON_VALUE(data, '$.summary') AS data
                   )
                 )
               );

    COMMIT;
    </copy>
    ```

    `JSON_SCALAR` converts the SQL vector to a native JSON vector value. `JSON_TRANSFORM` stores it at `$.embedding_e5_base`, alongside the summary, genre, and crew. The existing movie attributes and E5-small vectors retain their values.

2. Verify the number of populated JSON vectors.

    ```sql
    <copy>
    SELECT COUNT(*) AS embedded_movies
    FROM movies m
    WHERE JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR) IS NOT NULL;
    </copy>
    ```

    Confirm that the count matches the 3800 movie rows.

3. See how the dimensions stored in JSON match the model's output dimensions.

    ```sql
    <copy>
    SELECT VECTOR_DIMS(
             JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR)
           ) AS populated_dimensions
    FROM movies m
    WHERE JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR) IS NOT NULL
    FETCH FIRST 1 ROW ONLY;
    </copy>
    ```

    Confirm that `populated_dimensions` returns `768`.

4. Gather optimizer statistics after populating the vectors and before creating the index. Run this block as the user who owns `MOVIES`.

    ```sql
    <copy>
    BEGIN
      DBMS_STATS.GATHER_TABLE_STATS(
        ownname          => USER,
        tabname          => 'MOVIES',
        estimate_percent => DBMS_STATS.AUTO_SAMPLE_SIZE
      );
    END;
    /
    </copy>
    ```

5. Create the function-based HNSW index over the vector extracted from JSON.

    ```sql
    <copy>
    CREATE VECTOR INDEX summary_base_vec_idx
    ON movies (JSON_VALUE(data, '$.embedding_e5_base' RETURNING VECTOR))
    ORGANIZATION INMEMORY NEIGHBOR GRAPH
    DISTANCE COSINE
    WITH TARGET ACCURACY 95
    ONLINE;
    </copy>
    ```

    Function-based HNSW indexes require `ONLINE`. The expression extracts one vector per movie. Use the same JSON path, return type, and cosine metric in the searches below so the optimizer can match the index. Each indexed vector must have the same dimensions and element format.

    E5-small remains in a relational vector column; E5-base now resides in `DATA`. Each has its own HNSW index, and both use the same movie summaries.

## Task 4: Search the JSON embeddings

1. Search using the E5-base JSON vector and the matching model for the query embedding.

    ```sql
    <copy>
    SELECT m.title,
           m.year,
           JSON_QUERY(m.data, '$.genre' RETURNING CLOB) AS genre
    FROM movies m
    ORDER BY VECTOR_DISTANCE(
               JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR),
               VECTOR_EMBEDDING(
                 MULTILINGUAL_E5_BASE
                 USING 'a team of heroes working together to protect others' AS data
               ),
               COSINE
             )
    FETCH APPROX FIRST 5 ROWS ONLY
    WITH TARGET ACCURACY 90;
    </copy>
    ```

2. Compare the titles with the E5-small results from Lab 2.

    Different models can rank the same movies differently. Compare relevance using your application's questions and languages. You can also bring a compatible ONNX model and use a separate, model-specific embedding field and index.

## Task 5: Combine semantic search with filters

1. Limit the semantic search to Action movies released in 2000 or later.

    ```sql
    <copy>
    SELECT m.title,
           m.year,
           JSON_QUERY(m.data, '$.genre' RETURNING CLOB) AS genre
    FROM movies m
    WHERE m.year >= 2000
      AND JSON_EXISTS(m.data, '$.genre[*]?(@ == "Action")')
    ORDER BY VECTOR_DISTANCE(
               JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR),
               VECTOR_EMBEDDING(
                 MULTILINGUAL_E5_BASE
                 USING 'a team of heroes working together to protect others' AS data
               ),
               COSINE
             )
    FETCH APPROX FIRST 5 ROWS ONLY
    WITH TARGET ACCURACY 90;
    </copy>
    ```

    `YEAR` is a relational column, while `genre` and the E5-base vector reside in JSON. The query combines all three storage choices without returning a distance column.

## Learn More

- [Function-based HNSW indexes](https://docs.oracle.com/en/database/oracle/oracle-database/26/vecse/hierarchical-navigable-small-world-index-syntax-and-parameters.html)
- [JSON compatibility with the VECTOR data type](https://docs.oracle.com/en/database/oracle/oracle-database/26/vecse/json-compatibility-vector-data-type.html)

## Acknowledgements

* **Author** - Gael Palomino
* **Last Updated By/Date** - Gael Palomino, December 2026

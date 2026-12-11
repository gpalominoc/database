# Lab 1: Create a Hybrid Movie Table

## Introduction

Build a movie catalog that combines relational columns, JSON attributes, and a vector column in one table. Store identifiers, title, and year as relational values. Keep the summary, genre, and crew in JSON so the application can retain nested and optional attributes.

You will extract selected values from the imported collection and remove them from the JSON stored in the new table. The source collection remains available. Later labs add semantic search and expose the hybrid rows through a JSON-relational duality view.

Estimated Time: 15 minutes

### Objectives

- Import the movie documents.
- Extract identifiers, title, and year into physical relational columns.
- Preserve the remaining attributes in a native JSON column.
- Prepare a relational vector column for E5-small.
- Query relational values and JSON attributes together.

## Task 1: Import the movie collection

1. Load the movie JSON files into a database collection.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD.COPY_COLLECTION(
        collection_name => 'MOVIE_COLLECTION',
        file_uri_list   => 'https://objectstorage.us-ashburn-1.oraclecloud.com/n/c4u04/b/moviestream_landing/o/movie/*.json',
        format          => '{"ignoreblanklines":true}'
      );
    END;
    /
    </copy>
    ```

    `COPY_COLLECTION` creates the collection if needed and loads the documents into `MOVIE_COLLECTION.DATA`.

2. Confirm that the collection contains 3800 documents.

    ```sql
    <copy>
    SELECT COUNT(*) AS movie_count
    FROM movie_collection;
    </copy>
    ```

## Task 2: Create the hybrid movie table

1. Create the table used by the remaining labs.

    ```sql
    <copy>
    CREATE TABLE movies (
      id                  VARCHAR2(255) CONSTRAINT movies_pk PRIMARY KEY,
      movie_id            NUMBER NOT NULL,
      title               VARCHAR2(500 CHAR) NOT NULL,
      year                NUMBER(4) NOT NULL,
      data                JSON NOT NULL,
      embedding_e5_small  VECTOR(384, FLOAT32)
    );
    </copy>
    ```

    `ID` preserves the imported document's `_id`; `MOVIE_ID` preserves its numeric catalog identifier. `TITLE` and `YEAR` are physical relational columns. `DATA` holds the remaining attributes, including `summary`, `genre`, `crew`, and `cast`.

    Lab 2 populates `EMBEDDING_E5_SMALL` with the 384-dimensional multilingual E5-small model. Lab 3 adds the E5-base vector inside `DATA`, giving you two storage patterns to compare.

2. Extract the relational values with `JSON_VALUE`. Use `JSON_TRANSFORM` to remove those values from the JSON assigned to `DATA`.

    ```sql
    <copy>
    INSERT INTO movies (id, movie_id, title, year, data)
    SELECT JSON_VALUE(data, '$._id'
                      RETURNING VARCHAR2(255) ERROR ON ERROR),
           JSON_VALUE(data, '$.movie_id'
                      RETURNING NUMBER ERROR ON ERROR),
           JSON_VALUE(data, '$.title'
                      RETURNING VARCHAR2(500) ERROR ON ERROR),
           JSON_VALUE(data, '$.year'
                      RETURNING NUMBER ERROR ON ERROR),
           JSON_TRANSFORM(
             data,
             REMOVE '$._id',
             REMOVE '$.movie_id',
             REMOVE '$.title',
             REMOVE '$.year'
           )
    FROM movie_collection;

    COMMIT;
    </copy>
    ```

    Each promoted field now has one storage location in `MOVIES`. The remaining JSON values retain their source structure. The description is named `summary`; directors remain in `crew` entries whose `job` is `director`.

## Task 3: Inspect relational columns and JSON attributes

1. Select relational values alongside the genre array stored in JSON.

    ```sql
    <copy>
    SELECT m.id,
           m.movie_id,
           m.title,
           m.year,
           JSON_QUERY(m.data, '$.genre' RETURNING CLOB) AS genre
    FROM movies m
    ORDER BY m.movie_id
    FETCH FIRST 5 ROWS ONLY;
    </copy>
    ```

2. Inspect the JSON attributes for one movie.

    ```sql
    <copy>
    SELECT title,
           JSON_SERIALIZE(data RETURNING CLOB PRETTY) AS movie_attributes
    FROM movies
    ORDER BY movie_id
    FETCH FIRST 1 ROW ONLY;
    </copy>
    ```

    The JSON contains the summary, genre, crew, and other retained attributes. Its identifier, title, and year now reside in relational columns. Lab 2 uses the summary to generate embeddings and then creates the first HNSW vector index.

## Acknowledgements

* **Author** - Gael Palomino
* **Last Updated By/Date** - Gael Palomino, December 2026

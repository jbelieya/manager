const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const bcrypt = require('bcrypt'); 

const app = express();
app.use(cors());
app.use(express.json());

const db = mysql.createConnection({
  host: 'localhost',
  user: 'root',       
  password: '',       
  database: 'ptientmanage'
});

db.connect(err => {
  if (err) throw err;
  console.log('Connected to MySQL');
});


// Signup
app.post('/signup', (req, res) => {
  const { Firstname, Lastname, Birthdate, Address, City, PhoneNumber, Email, Password } = req.body;
  if (!Firstname || !Lastname || !Birthdate || !Email || !Password) 
    return res.status(400).json({ msg: "Required fields missing" });

  const hashedPassword = Password; // no hashing

  db.query(
    `INSERT INTO user 
     (Firstname, Lastname, Birthdate, Address, City, PhoneNumber, Email, Password)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [Firstname, Lastname, Birthdate, Address, City, PhoneNumber, Email, hashedPassword],
    (err, results) => {
      if (err) return res.status(400).json(err);
      res.json({ UserID: results.insertId });
    }
  );
});

// Login
app.post('/login', (req, res) => {
  const { Email, Password } = req.body;
  if (!Email || !Password) return res.status(400).json({ msg: "Email and password required" });

  db.query('SELECT * FROM user WHERE Email = ?', [Email], (err, results) => {
    if (err) return res.status(400).json(err);
    if (results.length === 0) return res.status(404).json({ msg: "User not found" });

    const user = results[0];
    if (Password !== user.Password) {
      return res.status(401).json({ msg: "Wrong password" });
    }

    const { Password: _, ...userData } = user;
    res.json({ msg: "Login successful", user: userData });
  });
});
app.post('/rendezvous', (req, res) => {
    const { 
        patient: patientName, 
        date, 
        heure, 
        statut, 
        Patient: patientData,
        userId,
        motif 
    } = req.body;

    const patientCin = patientData?.id; 
    
    if (!patientCin || !patientName || !date || !heure || !userId) {
        return res.status(400).json({ msg: "Données requises manquantes (CIN, nom du patient, date, heure, ou ID utilisateur)." });
    }

    // 1. Recherche du patient par CIN (id)
    db.query('SELECT * FROM patient WHERE id = ?', [patientCin], (err, patientResults) => {
        if (err) return res.status(500).json({ msg: "Erreur DB lors de la recherche du patient.", error: err });
        
        let finalPatient;

        if (patientResults.length === 0) {
            // Patient non trouvé: Insertion
            const { firstName, lastName } = patientData;
            
            db.query(
                `INSERT INTO patient (id, firstName, lastName) VALUES (?, ?, ?)`,
                [patientCin, firstName, lastName],
                (err, insertResult) => {
                    if (err) return res.status(500).json({ msg: "Erreur DB lors de l'insertion du patient.", error: err });
                    
                    finalPatient = { id: patientCin, firstName, lastName, fiche: [] };
                    insertRendezvous(finalPatient);
                }
            );

        } else {
            // Patient trouvé: Récupération des notes (fiche)
            finalPatient = patientResults[0];
            
            db.query('SELECT * FROM note WHERE idpatient = ? ORDER BY date DESC', [patientCin], (err, noteResults) => {
                if (err) return res.status(500).json({ msg: "Erreur DB lors de la récupération des notes.", error: err });
                
                finalPatient.fiche = noteResults;
                finalPatient.id = finalPatient.id;
                
                insertRendezvous(finalPatient);
            });
        }
    });

    // 3. Fonction d'insertion du rendez-vous
    const insertRendezvous = (patient) => {
        db.query(
            `INSERT INTO rendezvous (id,patient,date,heur,statut,user_id) 
             VALUES (?, ?, ?, ?, ?, ?)`,
            [patient.id,patientName, date, heure, statut, userId],
            (err, results) => {
                if (err) {
                    console.error("Erreur d'insertion du RV:", err);
                    return res.status(500).json({ msg: "Erreur DB lors de l'insertion du rendez-vous.", error: err });
                }

                res.json({ 
                    id: results.insertId,
                    msg: "Rendez-vous créé avec succès",
                    newRendezVous: {
                        id: results.insertId.toString(),
                        patient: patientName,
                        date: date,
                        heure: heure,
                        statut: statut,
                        userId: userId,
                        Patient: {
                            id: patient.id,
                            firstName: patient.firstName,
                            lastName: patient.lastName,
                            dob: patient.dob || undefined,
                            phone: patient.phone || undefined,
                            fiche: patient.fiche
                        }
                    }
                });
            }
        );
    };
});

app.get('/rendezvous', async (req, res) => {
    
  
    const query = `
        SELECT 
            r.id AS rdv_patient_cin, r.patient AS patient_name, r.date, r.heur, r.statut, r.user_id, 
            p.firstName, p.lastName, p.dob, p.phone
        FROM rendezvous r
        JOIN patient p ON r.id = p.id
        ORDER BY r.date , r.heur ;
    `;

    try {
        const [results] = await db.promise().query(query); 

        
        const rendezvousList = [];

        for (const row of results) {
            const patientCin = row.rdv_patient_cin;

      
            const [noteResults] = await db.promise().query('SELECT * FROM note WHERE idpatient = ? ORDER BY date DESC', [patientCin]);
        
            rendezvousList.push({
              
                id: row.rdv_patient_cin, 
                patient: row.patient_name,
                date: row.date,
                heure: row.heur,
                statut: row.statut,
                userId: row.user_id,
            
                
                Patient: {
                    id: row.rdv_patient_cin,
                    firstName: row.firstName,
                    lastName: row.lastName,
                    dob: row.dob,
                    phone: row.phone,
                    fiche: noteResults
                }
            });
        }
        res.json(rendezvousList);
        
    } catch (err) {
        console.error("Erreur DB lors de la récupération des RV:", err);
        return res.status(500).json({ msg: "Erreur DB lors de la récupération des rendez-vous.", error: err });
    }
});

app.post('/notes', (req, res) => {
    const { 
        id, // ID de la note (généré côté client)
        date, // Date ISO (générée côté client)
        doctor, 
        content, // Ancien champ content (gardé pour l'interface mais peut être une chaîne vide)
        idPatient, // Clé étrangère
        duree, 
        motif, 
        symptomes, 
        examenClinique, 
        diagnostic, 
        traitement, 
        bilanDemande
    } = req.body;

    if (!id || !idPatient || !doctor || !date || !motif || !symptomes) {
        return res.status(400).json({ msg: "Données de note requises manquantes (id, idPatient, doctor, date, motif, symptomes)." });
    }

    const query = `
        INSERT INTO note 
        (id, date, doctor, content, idPatient, duree, motif, symptomes, examenClinique, diagnostic, traitement, bilanDemande)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    // Les valeurs doivent correspondre à l'ordre des colonnes dans la requête SQL
    const values = [
        id, date, doctor, content, idPatient, duree, motif, symptomes, examenClinique, diagnostic, traitement, bilanDemande
    ];

    db.query(query, values, (err, results) => {
        if (err) {
            console.error("Erreur DB lors de l'insertion de la note:", err);
            return res.status(500).json({ msg: "Erreur DB lors de l'enregistrement de la note.", error: err });
        }
        
        // Retourne la note insérée (ou l'ID)
        res.status(201).json({ 
            msg: "Note de consultation enregistrée avec succès.", 
            noteId: id,
            patientId: idPatient
        });
    });
    const reqe=`update rendezvous set statut='Confirmé' where id=?`;
    db.query(reqe,[idPatient],(err,result)=>{
        if(err){
            console.error("errer",err);
        }
        
    });
});
app.put('/patients/:id', (req, res) => {
    const patientId = req.params.id;
    const { dob, phone } = req.body;

    if (!dob && !phone) {
        return res.status(400).json({ msg: "entre le date de naissanse et le tel" });
    }

    let query = 'UPDATE patient SET ';
    const updates = [];
    const values = [];

    if (dob) {
        updates.push('dob = ?');
        values.push(dob);
    }
    if (phone) {
        updates.push('phone = ?');
        values.push(phone);
    }

    query += updates.join(', ') + ' WHERE id = ?';
    values.push(patientId);

    db.query(query, values, (err, results) => {
        if (err) {
            console.error("errer", err);
            return res.status(500).json({ msg: "errrer", error: err });
        }
        if (results.affectedRows === 0) {
            return res.status(404).json({ msg: "errer" });
        }
        res.json({ msg: "errere" });
    });
});
// Backend Node.js/Express (AJOUTER CECI)
app.delete('/rendezvous/:id', (req, res) => {
    const rdvId = req.params.id;
    // Supprimer le RV en utilisant l'ID du RV (auto-incrémenté)
    // NOTE: Votre table 'rendezvous' n'a pas de colonne ID auto-incrémentée visible dans le code, 
    // elle utilise 'id' comme CIN. Si vous voulez supprimer par ID de ligne, la requête doit être ajustée.
    // **Hypothèse: Vous utilisez le `id` (qui est le CIN) pour la suppression, ce qui n'est pas idéal.**
    // Si la colonne `id` du RV est l'auto-incrément, utilisez cette requête:
    db.query('DELETE FROM rendezvous WHERE id = ?', [rdvId], (err, results) => {
         if (err) return res.status(500).json({ msg: "Erreur de suppression.", error: err });
         if (results.affectedRows === 0) return res.status(404).json({ msg: "Rendez-vous non trouvé." });
         res.json({ msg: "Rendez-vous supprimé avec succès." });
    });
});
app.listen(3000, () => console.log('Server running on http://localhost:3000'));
